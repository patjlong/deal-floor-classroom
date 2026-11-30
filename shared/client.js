// THE DEAL FLOOR: the one client API every page uses (SPEC section 1). Plain ES module, no dependencies.
//
//   import { connect, getDeviceId, createRoom } from '/shared/client.js'
//   createRoom() -> Promise<{room, key}>
//   const conn = connect({ room, dev, key /* presenter only */, onState(view, v), onStatus(s), onGone(reason) })
//   conn.send(msg)  -> Promise<{ok, reason?}>        a player message ({t:'join', grp:3}); the server sets `dev`
//   conn.admin(msg) -> Promise<{ok, reason?}>        a presenter message ({op:'step', step:3}); needs `key`
//   conn.close()
//
// onStatus gets 'connecting' | 'up' | 'reconnecting'. onState gets the personalized view (the full presenter view
// when a key was given) and its version v (= view.seq). onGone(reason) is optional: the room does not exist or
// has expired, so the page should say so (the client keeps trying quietly, a new room needs a new link).
//
// Transport: WebSocket first. After 2 failed socket attempts in a row it falls back to long-polling
// (GET /poll held up to 20 s, POST /msg for sends) and tries the socket again now and then. A socket that opens
// but drops within STABLE_MS counts as a failed attempt too (a filter that cuts sockets right after the upgrade).
// A socket only counts once it has delivered a view (the server sends one the moment it accepts the socket): until
// then a running poll loop keeps going and sends go by POST, and a socket that opens but brings no view within
// FIRST_VIEW_MS (a buffering proxy) is closed and counted as a failed attempt.
// One poll, body included, is cut off after 30 s; a poll loop stuck longer than that is replaced.
// Reconnects use jittered backoff of 0.5 to 4 s. Extra options for tests and tools: `base` (origin, default
// the page's own), `WebSocket`, `fetch`, `postTimeoutMs`, `firstViewMs`. A POST that hangs is cut off after 8 s and
// retried.
//
// Order: every message carries this page's id (`cid`) and a counter (`cn`) that only goes up. A message whose first
// copy was lost can still land by its retry many seconds later; the engine refuses it (ok, code 'stale') when a
// newer message of the same kind from this page was already applied, so a late "step 6" never undoes "step 7".

const MEM = {};   // fallback store when localStorage is blocked (private mode, embedded browsers)

function rand(n) {
  let out = '';
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  try {
    const b = new Uint8Array(n);
    globalThis.crypto.getRandomValues(b);
    for (const x of b) out += chars[x % chars.length];
    return out;
  } catch (e) { /* fall through */ }
  for (let i = 0; i < n; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function store(kind) {
  try { return globalThis[kind] || null; } catch (e) { return null; }
}

// A stable id for this phone or this presenter browser. localStorage first, then sessionStorage, then memory.
export function getDeviceId() {
  const key = 'df-dev';
  for (const kind of ['localStorage', 'sessionStorage']) {
    try {
      const s = store(kind);
      if (!s) continue;
      let id = s.getItem(key);
      if (!id || !/^[\w.:-]{4,64}$/.test(id)) { id = 'd' + rand(10); s.setItem(key, id); }
      return id;
    } catch (e) { /* try the next store */ }
  }
  if (!MEM[key]) MEM[key] = 'd' + rand(10);
  return MEM[key];
}

function originOf(opts) {
  if (opts && opts.base) return String(opts.base).replace(/\/+$/, '');
  try { if (globalThis.location && globalThis.location.origin && globalThis.location.origin !== 'null') return globalThis.location.origin; } catch (e) { /* ignore */ }
  return '';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POST_TIMEOUT_MS = 8000;   // one POST /msg try; a stalled one is cut off and retried (3 tries in all)
const POLL_TIMEOUT_MS = 30000;  // one GET /poll, headers and body (the server holds it at most 20 s)
const STABLE_MS = 10000;        // a socket up this long (and with a view) is a working socket
const FIRST_VIEW_MS = 5000;     // an open socket must bring its first view within this, or it is dropped
const KEY_OK = /^[\w.-]{1,256}$/;  // a key that fits in a WebSocket subprotocol ('dfk.<key>')

// One id per page load and a counter that only goes up (see Order above). Module level, so a reconnect with a new
// connect() keeps counting up instead of starting over.
const PAGE_CID = 'c' + rand(8);
let pageCn = 0;

// Make a new room. Resolves { room, key }. Rejects with an Error whose `.reason` is plain words for the screen.
export async function createRoom(opts = {}) {
  const f = opts.fetch || globalThis.fetch.bind(globalThis);
  let res;
  try {
    res = await f(originOf(opts) + '/api/room' + (opts.intro === undefined ? '' : '?intro=' + encodeURIComponent(opts.intro)), { method: 'POST' });
  } catch (e) {
    const err = new Error('No connection. Check the Wi-Fi and try again.');
    err.reason = err.message;
    throw err;
  }
  let body = null;
  try { body = await res.json(); } catch (e) { /* not json */ }
  if (!res.ok || !body || !body.ok || !body.room || !body.key) {
    const err = new Error((body && body.reason) || 'Could not start a game. Try again.');
    err.reason = err.message;
    err.status = res.status;
    throw err;
  }
  return { room: body.room, key: body.key };
}

// Does this room still exist? Resolves true, false, or null when we could not tell (offline).
export async function roomExists(room, opts = {}) {
  const f = opts.fetch || globalThis.fetch.bind(globalThis);
  // true: the room answered. false: only the room service's own 404 "No such room.". null: could not tell (a 500
  // from an overloaded room, a proxy page, any other 404, a parse error or no network), so the caller keeps trying.
  try {
    const res = await f(originOf(opts) + '/api/room/' + encodeURIComponent(room) + '/info');
    if (!res || (res.status !== 200 && res.status !== 404)) return null;
    let body = null;
    try { body = await res.json(); } catch (e) { return null; }
    if (res.status === 404) return body && body.reason === 'No such room.' ? false : null;
    return body && body.ok === true ? true : null;
  } catch (e) {
    return null;
  }
}

export function connect(opts = {}) {
  const room = String(opts.room || '').toUpperCase();
  const dev = opts.dev || getDeviceId();
  const key = opts.key || null;
  const onState = typeof opts.onState === 'function' ? opts.onState : () => {};
  const onStatusCb = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};
  const onGone = typeof opts.onGone === 'function' ? opts.onGone : () => {};
  const WS = 'WebSocket' in opts ? opts.WebSocket : globalThis.WebSocket;   // opts.WebSocket: null forces polling
  const doFetch = opts.fetch || (globalThis.fetch ? globalThis.fetch.bind(globalThis) : null);
  const postTimeoutMs = Number(opts.postTimeoutMs) > 0 ? Number(opts.postTimeoutMs) : POST_TIMEOUT_MS;   // tests shorten it
  const origin = originOf(opts);
  const base = origin + '/api/room/' + encodeURIComponent(room);
  const wsBase = base.replace(/^http/, 'ws');

  let closed = false;
  let status = null;
  let everUp = false;
  let mode = WS ? 'ws' : 'poll';
  let ws = null;
  let wsOpen = false;
  let failedWs = 0;        // consecutive socket attempts that never opened or dropped within STABLE_MS
  let attempt = 0;         // backoff exponent
  let timer = null;        // reconnect timer
  let pingTimer = null;
  let lastRecv = 0;
  let pollRun = 0;         // bumps to cancel a running poll loop
  let pollAbort = null;
  let pollAt = 0;          // when the running poll request started
  const pollTimeoutMs = Number(opts.pollTimeoutMs) > 0 ? Number(opts.pollTimeoutMs) : POLL_TIMEOUT_MS;   // tests shorten it
  const stableMs = Number(opts.stableMs) > 0 ? Number(opts.stableMs) : STABLE_MS;
  const firstViewMs = Number(opts.firstViewMs) > 0 ? Number(opts.firstViewMs) : FIRST_VIEW_MS;
  let wsRetryTimer = null;
  let gone = false;
  let pollUp = false;      // the long-poll loop last succeeded
  let lastGen = -Infinity;
  let lastSeq = -1;
  let seq = 0;
  const postAborts = new Set();
  const pending = new Map();   // rid -> { socket, finish }

  function finishSocketSends(socket, result) {
    for (const [rid, send] of pending) {
      if (socket && send.socket !== socket) continue;
      pending.delete(rid);
      send.finish(result);
    }
  }

  function setStatus(s) {
    if (status === s) return;
    status = s;
    try { onStatusCb(s); } catch (e) { /* a page bug must not break the connection */ }
  }
  // a socket retry while polling works must not flash 'reconnecting'
  const markDown = () => { if (mode === 'poll' && pollUp) return; setStatus(everUp ? 'reconnecting' : 'connecting'); };
  const markUp = () => { everUp = true; setStatus('up'); };

  function backoff() {
    const base = Math.min(4000, 500 * Math.pow(2, attempt));
    attempt = Math.min(attempt + 1, 6);
    return Math.max(500, base * (0.5 + Math.random() * 0.5));
  }

  function deliver(view) {
    if (!view || typeof view !== 'object') return;
    const g = Number.isFinite(view.gen) ? view.gen : 0;
    const s = Number.isFinite(view.seq) ? view.seq : 0;
    if (g < lastGen || (g === lastGen && s < lastSeq)) return;   // out of order: drop
    lastGen = g;
    lastSeq = s;
    try { onState(view, s); } catch (e) { /* a page bug must not break the connection */ }
  }

  function markGone(reason) {
    if (gone) return;
    gone = true;
    try { onGone(reason || 'This game is not running.'); } catch (e) { /* ignore */ }
  }

  // ---------- WebSocket ----------

  function stopPing() { if (pingTimer) { clearInterval(pingTimer); pingTimer = null; } }

  function startWs() {
    if (closed || !WS) { startPoll(); return; }
    clearTimeout(timer);
    if (ws) {
      // never two sockets at once: drop the old attempt quietly (its handlers see ws !== sock and do nothing)
      const old = ws;
      ws = null;
      wsOpen = false;
      stopPing();
      finishSocketSends(old);
      try { old.close(); } catch (e) { /* ignore */ }
    }
    markDown();
    let sock;
    let opened = false;
    let gotView = false;     // the socket delivered a view: only then is it used (a socket can open and stay silent)
    let timeUp = false;      // up for stableMs
    let stable = false;      // a view AND up for stableMs: only then is the failure count reset (a view alone is
                             // not enough: a filter may pass the first view and then cut the socket)
    let stableTimer = null;
    let viewTimer = null;
    const markStable = () => {
      if (stable || ws !== sock || !timeUp || !gotView) return;
      stable = true;
      clearTimeout(stableTimer);
      failedWs = 0;
      attempt = 0;
    };
    // the first view proves the socket carries frames: switch to it now (a poll loop that was running stops)
    const firstView = () => {
      if (gotView || ws !== sock || closed) return;
      gotView = true;
      clearTimeout(viewTimer);
      wsOpen = true;
      if (mode === 'poll') stopPoll();
      mode = 'ws';
      pollUp = false;
      clearTimeout(wsRetryTimer);
      markUp();
      markStable();
    };
    try {
      // the presenter key rides in a subprotocol, never in the URL (URLs end up in logs and network captures)
      const url = wsBase + '/ws?dev=' + encodeURIComponent(dev);
      if (!key) sock = new WS(url);
      else if (KEY_OK.test(key)) sock = new WS(url, ['df', 'dfk.' + key]);
      else sock = new WS(url + '&key=' + encodeURIComponent(key));   // a key a subprotocol cannot carry
    } catch (e) {
      failedWs += 1;
      next();
      return;
    }
    ws = sock;
    // never wait on a socket that does not open (some runtimes, like Node's WebSocket, send `error` but no `close`)
    const openTimer = setTimeout(() => { if (!opened) { try { sock.close(); } catch (e) { /* ignore */ } lost(null); } }, 8000);

    sock.onopen = () => {
      if (closed || ws !== sock) { try { sock.close(); } catch (e) { /* ignore */ } return; }
      opened = true;
      clearTimeout(openTimer);
      stableTimer = setTimeout(() => { timeUp = true; markStable(); }, stableMs);
      // open but silent (a proxy that holds frames back): give up on it and count it as a failed attempt
      viewTimer = setTimeout(() => { if (!gotView && ws === sock) { try { sock.close(); } catch (e) { /* ignore */ } lost(null); } }, firstViewMs);
      lastRecv = Date.now();
      stopPing();
      pingTimer = setInterval(() => {
        if (ws !== sock) return;
        if (Date.now() - lastRecv > 45000) { try { sock.close(); } catch (e) { /* ignore */ } return; }   // dead link
        try { sock.send('ping'); } catch (e) { /* the close event follows */ }
      }, 15000);
    };

    sock.onmessage = (ev) => {
      if (ws !== sock || closed) return;
      lastRecv = Date.now();
      const d = ev.data;
      if (typeof d !== 'string' || d === 'pong') return;
      let m;
      try { m = JSON.parse(d); } catch (e) { return; }
      if (!m) return;
      if (m.t === 'view') { firstView(); deliver(m.view); }
      else if (m.t === 'ack') {
        const send = pending.get(m.rid);
        if (send && send.socket === sock) {
          pending.delete(m.rid);
          send.finish({ ok: !!m.ok, reason: m.reason || '' });
        }
      }
    };

    const lost = (ev) => {
      clearTimeout(openTimer);
      clearTimeout(stableTimer);
      clearTimeout(viewTimer);
      if (ws === sock) { ws = null; wsOpen = false; stopPing(); } else return;
      try { sock.close(); } catch (e) { /* ignore */ }
      if (closed) return;
      if (ev && ev.code === 4001) {
        const reason = 'This game has ended.';
        finishSocketSends(sock, { ok: false, reason });
        markGone(reason);
      } else {
        finishSocketSends(sock);
      }
      if (!stable) failedWs += 1;   // never opened, or opened and dropped at once
      next();
    };
    sock.onclose = lost;
    // `close` normally follows `error`; if it does not, treat the socket as lost anyway (lost() runs once per socket)
    sock.onerror = () => { setTimeout(() => lost(null), opened ? 1500 : 0); };
  }

  // after a socket is lost or failed to open
  function next() {
    if (closed) return;
    markDown();
    if (failedWs >= 2) { startPoll(); return; }
    clearTimeout(timer);
    timer = setTimeout(startWs, backoff());
  }

  // ---------- long-poll fallback ----------

  function stopPoll() {
    pollRun += 1;
    if (pollAbort) { try { pollAbort.abort(); } catch (e) { /* ignore */ } pollAbort = null; }
  }

  function startPoll() {
    if (closed || !doFetch) return;
    armWsRetry();
    if (mode === 'poll' && pollAbort) {
      if (Date.now() - pollAt < pollTimeoutMs + 5000) return;   // already running
      stopPoll();   // stuck (a request that never settles): replace the loop
    }
    mode = 'poll';
    pollUp = false;
    markDown();
    const run = ++pollRun;
    (async () => {
      while (!closed && run === pollRun) {
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        pollAbort = ctl || { abort() {} };
        pollAt = Date.now();
        // the killer covers the whole request, body included: a body that stalls after its headers is cut off too,
        // even where an abort does not reach a pending res.json()
        let kill = null;
        const killed = new Promise((resolve, reject) => { kill = reject; });
        killed.catch(() => { /* raced below */ });
        const killer = setTimeout(() => {
          try { if (ctl) ctl.abort(); } catch (e) { /* ignore */ }
          kill(new Error('timeout'));
        }, pollTimeoutMs);
        try {
          // the presenter key goes in a header, never in the URL
          const url = base + '/poll?dev=' + encodeURIComponent(dev) + '&v=' + lastSeq;
          const init = { cache: 'no-store' };
          if (ctl) init.signal = ctl.signal;
          if (key) init.headers = { 'x-df-key': key };
          const req = doFetch(url, init);
          if (req && typeof req.catch === 'function') req.catch(() => { /* a late failure after the killer is ignored */ });
          const res = await Promise.race([req, killed]);
          if (run !== pollRun || closed) return;
          if (res.status === 404) {
            // only the room service's own "No such room." means gone; a proxy page or any other 404 is retried
            let gb = null;
            try {
              const gp = res.json();
              if (gp && typeof gp.catch === 'function') gp.catch(() => { /* ignored after the killer */ });
              gb = await Promise.race([gp, killed]);
            } catch (e) { gb = null; }
            if (run !== pollRun || closed) return;
            if (gb && gb.reason === 'No such room.') { markGone('This game is not running.'); throw new Error('gone'); }
            throw new Error('bad');
          }
          const jp = res.json();
          if (jp && typeof jp.catch === 'function') jp.catch(() => { /* ignored after the killer */ });
          const body = await Promise.race([jp, killed]);
          clearTimeout(killer);
          if (run !== pollRun || closed) return;
          if (!body || !body.ok) throw new Error('bad');
          attempt = 0;
          pollUp = true;
          markUp();
          if (body.view) deliver(body.view);
        } catch (e) {
          if (run !== pollRun || closed) return;
          pollUp = false;
          markDown();
          await sleep(backoff());
        } finally { clearTimeout(killer); }
      }
    })();
  }

  // while polling, see now and then whether a socket works again and go back to it
  function armWsRetry() {
    clearTimeout(wsRetryTimer);
    if (!WS || closed) return;
    wsRetryTimer = setTimeout(() => {
      if (closed || mode !== 'poll') return;
      if (ws) { armWsRetry(); return; }   // a socket attempt is already under way
      failedWs = 1;   // one more failed attempt sends us straight back to polling
      startWs();
    }, 45000);
  }

  // ---------- sending ----------

  function newId() {
    seq += 1;
    return dev + '-' + Date.now().toString(36) + '-' + seq + rand(3);
  }

  async function post(msg) {
    if (!doFetch) return { ok: false, reason: 'No connection.' };
    let last = { ok: false, reason: 'No connection. Trying again.' };
    for (let i = 0; i < 3 && !closed; i++) {
      // each try gets POST_TIMEOUT_MS: a request that hangs on bad Wi-Fi is cut off and tried again (same id)
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      let tm = null;
      let cancel;
      try {
        const attempt = (async () => {
          const r = await doFetch(base + '/msg', {
            method: 'POST',
            headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({ dev, key: key || undefined, msg }),
            signal: ctl ? ctl.signal : undefined,
          });
          let b = null;
          try { b = await r.json(); } catch (e) { /* not json */ }
          return { res: r, body: b };
        })();
        const timeout = new Promise((resolve, reject) => {
          cancel = () => {
            try { if (ctl) ctl.abort(); } catch (e) { /* ignore */ }
            reject(new Error('request cancelled'));
          };
          postAborts.add(cancel);
          tm = setTimeout(cancel, postTimeoutMs);
        });
        attempt.catch(() => { /* an aborted or late attempt is ignored */ });
        timeout.catch(() => { /* the race below reports it */ });
        const { res, body } = await Promise.race([attempt, timeout]);
        if (closed) break;
        if (body && typeof body.ok === 'boolean') {
          if (res.status === 404 && body.reason === 'No such room.') markGone('This game is not running.');
          return { ok: body.ok, reason: body.reason || '' };
        }
        if (res.status >= 400 && res.status < 500) return { ok: false, reason: 'Something went wrong. Try again.' };
      } catch (e) { /* network or timeout: retry */ } finally {
        clearTimeout(tm);
        postAborts.delete(cancel);
      }
      if (!closed && i < 2) await sleep(400 * (i + 1));
    }
    return closed ? { ok: false, reason: 'Closed.' } : last;
  }

  // The same message id is reused on every retry, so the engine drops a duplicate that was already applied.
  async function sendMsg(msg) {
    if (closed) return { ok: false, reason: 'Closed.' };
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return { ok: false, reason: 'Something went wrong. Try again.' };
    const out = { ...msg };
    if (out.id === undefined || out.id === null) out.id = newId();
    if (out.cid === undefined) { pageCn += 1; out.cid = PAGE_CID; out.cn = pageCn; }   // every retry keeps this stamp
    if (ws && wsOpen) {
      const socket = ws;
      const rid = newId();
      try {
        const res = await new Promise((resolve, reject) => {
          const t = setTimeout(() => { pending.delete(rid); reject(new Error('timeout')); }, 6000);
          pending.set(rid, { socket, finish: (result) => {
            clearTimeout(t);
            if (result) resolve(result);
            else reject(new Error('socket lost'));
          } });
          try { socket.send(JSON.stringify({ ...out, rid })); } catch (e) { clearTimeout(t); pending.delete(rid); reject(e); }
        });
        return res;
      } catch (e) { /* no answer: fall through to POST (safe: same id) */ }
    }
    if (closed) return { ok: false, reason: 'Closed.' };
    return post(out);
  }

  const api = {
    send: (msg) => sendMsg(msg),
    admin: (msg) => sendMsg({ ...(msg || {}), t: 'admin' }),
    close() {
      closed = true;
      clearTimeout(timer);
      clearTimeout(wsRetryTimer);
      stopPing();
      stopPoll();
      for (const cancel of postAborts) cancel();
      try { if (ws) ws.close(); } catch (e) { /* ignore */ }
      ws = null;
      finishSocketSends(null, { ok: false, reason: 'Closed.' });
      removeListeners();
    },
    get status() { return status; },
    get mode() { return mode; },
    get dev() { return dev; },
    get room() { return room; },
  };

  // A phone that was asleep or lost signal: reconnect right away instead of waiting out the backoff.
  function wake() {
    if (closed) return;
    if (mode === 'ws' && wsOpen) {
      if (Date.now() - lastRecv > 20000) { try { ws.close(); } catch (e) { /* ignore */ } }
      return;
    }
    attempt = 0;
    if (mode === 'poll') { if (ws) return; failedWs = 1; startWs(); return; }   // (an attempt is under way already)
    clearTimeout(timer);
    startWs();
  }
  let removeListeners = () => {};
  try {
    if (globalThis.addEventListener && globalThis.document) {
      const onVis = () => { if (globalThis.document.visibilityState === 'visible') wake(); };
      globalThis.addEventListener('online', wake);
      globalThis.document.addEventListener('visibilitychange', onVis);
      removeListeners = () => {
        globalThis.removeEventListener('online', wake);
        globalThis.document.removeEventListener('visibilitychange', onVis);
      };
    }
  } catch (e) { /* not a browser */ }

  setStatus('connecting');
  if (mode === 'ws') startWs(); else startPoll();
  return api;
}
