// THE DEAL FLOOR: the GameRoom Durable Object (SPEC section 1). One per room code.
//
// Holds the pure engine state (shared/engine.js) as the single authority, uses the WebSocket Hibernation API,
// and sends each phone only its own personalized view (the presenter gets the full view).
//   - changes are debounced ~100 ms before views are pushed; a socket or a held long-poll only gets a view whose
//     content changed for it (seq alone moving, because some other group voted, sends nothing)
//   - state is persisted on every change, so it survives eviction; alarms drive vote timeouts, the deal
//     window, bots and the 12 hour idle expiry
//   - lastActive is persisted at least once a minute (META_SAVE_MS), so an evicted and rebuilt room never judges
//     its idle time from an old saved value; a room with a socket that still pings is never wiped
//   - a socket counts as connected only while it is heard from (a message or its 15 s ping) within SOCKET_STALE_MS;
//     a locked phone or frozen tab drops out of the vote count and later gives up its seat, like a closed one
//   - practice bots sleep when no human has been active for BOT_IDLE_MS, so a forgotten practice room stops waking;
//     only real messages and new sockets count as activity (a long-poll, like a socket ping, only keeps the room)
//   - a stale socket of a device that has another live channel is closed, and a stale-check is never in the past
//   - fallback transport: POST /msg and long-poll /poll (at most 20 s per poll)
//   - the long-poll leases (when each fallback phone was last heard from) are saved to storage, at most every
//     LEASE_SAVE_MS per phone: a wake restores the saved time, never a fresh one, so a gone phone is dropped 30 s after
//     its last poll even when the room sleeps in between (a wake alone can never renew a lease)
//   - socket slots: ADMIN_SLOTS are kept for the presenter, a device has at most DEV_SOCKETS open (a new one closes
//     its oldest), and a full room closes the oldest socket that never joined (from the IP holding the most of them)
//     to make room; a device holds at most DEV_WAITERS long-polls at once
//   - the presenter's key comes in the `dfk.<key>` WebSocket subprotocol or the x-df-key header, never in a URL
//     (?key= still works for old pages and tools)
//   - nothing in a handler is allowed to throw out of it
import { DurableObject } from 'cloudflare:workers';
import {
  createGame, handle, tick, setConnectedMany, nextAlarm, viewFor, presenterView, botStep, botsDue, makeRng,
} from '../shared/engine.js';
import * as DATA from '../shared/data.js';
import { humanTeamBotMsgs } from './botfill.js';
import { MAX_BYTES, isDev, json, keyMatches } from './util.js';

const IDLE_MS = 12 * 3600 * 1000;     // rooms expire after 12 hours idle (env.IDLE_MS overrides it for tests)
const DEBOUNCE_MS = 100;
const POLL_HOLD_MS = 20000;           // a long-poll holds at most 20 s
const POLL_LIVE_MS = 30000;           // a device is connected if it polled or posted in the last 30 s
const MAX_SOCKETS = 400;
const ADMIN_SLOTS = 10;               // sockets above MAX_SOCKETS that only the presenter (a valid key) may use
const DEV_SOCKETS = 3;                // open sockets per device id (tabs of one browser); a new one closes the oldest
const DEV_WAITERS = 3;                // held long-polls per device id; one more gets 429 and backs off
const GUEST_WAITERS = 100;            // long-polls held room-wide for devices not in the game (no seat, no drill answer)
const PARK_MS = 10000;                // a parked guest poll ends after 10 to 20 s (spread, so a flood never re-polls at once)
const GUEST_GRACE_MS = 15000;         // a full room may close a socket that has not joined after this long
const LEASE_SAVE_MS = 10000;          // a poll lease is written to storage at most this often per device
const KEY_PROTO = 'dfk.';             // WebSocket subprotocol that carries the presenter key ('df' is answered)
const META_SAVE_MS = 60 * 1000;      // lastActive is saved at least this often (never more stale than this)
const SOCKET_STALE_MS = 45000;        // a socket not heard from this long (3 missed pings) is not connected
const BOT_IDLE_MS = 10 * 60 * 1000;   // practice bots sleep after this long with no human message (env.BOT_IDLE_MS)
const RATE_WINDOW_MS = 5000;
const RATE_MAX = 80;                  // messages per phone per window (a stuck loop, not a human)
// New players per IP (a token bucket per room). A whole class behind one school NAT gets in at once; a script
// that invents device ids is slowed to one new player a second. env.JOIN_BURST / env.JOIN_PER_SEC override it.
const JOIN_BURST = 60;
const JOIN_PER_SEC = 1;
const ROUTE = /^\/api\/room\/([A-Za-z]{4})\/([a-z]+)$/;

function revive(text) {
  try {
    const s = JSON.parse(text);
    if (s && typeof s === 'object' && s.teams && s.players && Array.isArray(s.ballots)) return s;
  } catch (e) { /* fall through */ }
  return createGame(DATA);
}

// The body as text, or null when it is (or claims to be) longer than max bytes. Reads chunk by chunk and cancels
// the stream as soon as it is too long, so a huge upload is never held in memory.
export async function readCapped(request, max) {
  const len = Number(request.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    size += chunk.byteLength;
    if (size > max) {
      try { await reader.cancel(); } catch (e) { /* ignore */ }
      return null;
    }
    parts.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

const ipOf = (request) => request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || 'local';

// Inject the server clock into an already-stringified view (phones use it to correct clock skew).
const withNow = (j, now) => j.slice(0, -1) + ',"now":' + now + '}';

// A view's content without its seq (every view starts {"v":2,"gen":G,"seq":S,...}). Two views with the same key
// draw the same screen, so the newer one is not sent. If the shape ever changes, the whole JSON is the key.
const SEQ_AT = /^(\{"v":\d+,"gen":-?\d+,)"seq":-?\d+,/;
export const contentKey = (j) => j.replace(SEQ_AT, '$1');

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.meta = null;           // { code, keyHash, created, lastActive }
    this.state = null;          // engine state
    this.metaSavedActive = 0;   // the lastActive value last written to storage
    this.wsSeen = new Map();    // ws -> last message time (in memory; the ping time comes from the runtime)
    this.alarmAt = null;
    this.bTimer = null;
    this.polled = new Map();    // dev -> last time it polled or posted (devices with no socket)
    this.waiters = new Set();   // pending long-polls: { dev, admin, v, resolve }
    this.parked = new Set();    // guest long-polls past GUEST_WAITERS: { dev, resolve }, woken only by their own join
    this.parkedBy = new Map();  // dev -> parked polls it holds
    this.sent = new Map();      // ws -> last view JSON sent on it
    this.rate = new Map();      // dev -> { t, n }
    this.pollers = new Map();   // dev -> last GET /poll (a live fallback channel; a bare POST is not one)
    this.pollSent = new Map();  // (admin ? 'A:' : '') + dev -> { seq, key } of the last view a poll returned
    this.joinGate = new Map();  // ip -> { tokens, t } for new players
    this.leaseSaved = new Map(); // dev -> the poll lease time last written to storage ('leases')
    this.restartVoters = new Map(); // dev -> original open ballot, until the socket returns
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch (e) { /* optional */ }
    ctx.blockConcurrencyWhile(async () => {
      try {
        const [meta, st, leases] = await Promise.all([
          ctx.storage.get('meta'), ctx.storage.get('state'), ctx.storage.get('leases'),
        ]);
        if (meta) {
          this.meta = meta;
          this.state = revive(st);
          const now = Date.now();
          this.metaSavedActive = meta.lastActive;   // what storage holds; touch() refreshes it once a minute
          // A long-poll phone keeps the lease it really had when the room went to sleep (its saved last poll), so an
          // open vote is not decided at once by the socket phones alone. The wake never grants a new lease: a phone
          // that is gone is dropped 30 s after its last poll, however often the room sleeps and wakes in between.
          this.restoreLeases(leases, now);
          // A process restart loses its sockets. Keep the saved electorate for an existing ballot until its
          // original deadline. An ordinary wake with retained sockets still uses their real liveness.
          if (this.state && !ctx.getWebSockets().length) {
            const ballots = new Map(this.state.ballots.filter((b) => b.status === 'open' && b.expiresAt > now)
              .map((b) => [b.grp, b.id]));
            for (const [dev, player] of Object.entries(this.state.players)) {
              if (player.connected !== false && !this.leaseSaved.has(dev) && ballots.has(player.grp)) {
                this.restartVoters.set(dev, ballots.get(player.grp));
              }
            }
          }
          const restored = this.state;
          if (restored?.coldOpen) this.state = tick(restored, now, { bots: this.botsAwake(now) });
          if (this.syncConnected(now) || this.state !== restored) await this.commit(now);
        }
      } catch (e) { /* a room that cannot load acts as missing */ }
    });
  }

  // The saved leases back into memory. Only a lease that is still running counts; nothing new is granted.
  restoreLeases(saved, now) {
    if (!saved || typeof saved !== 'object') return;
    for (const [dev, t] of Object.entries(saved)) {
      if (!isDev(dev) || !Number.isFinite(t)) continue;
      this.leaseSaved.set(dev, t);
      if (now - t < POLL_LIVE_MS) this.polled.set(dev, Math.min(t, now));
    }
  }

  // A poll or POST from this device: it is live for POLL_LIVE_MS from `t`. The lease is saved now and then.
  noteLive(dev, t) {
    this.polled.set(dev, t);
    const leases = this.leasesToSave(Math.max(t, Date.now()));
    if (leases) {
      try { this.ctx.storage.put('leases', leases).catch(() => { /* the next poll or commit retries */ }); } catch (e) { /* ignore */ }
    }
  }

  // The running leases of players, when one is new or moved by LEASE_SAVE_MS since it was last saved (else null).
  // Only players are kept: a made-up device id that never joined costs no storage.
  leasesToSave(now) {
    if (!this.state || !this.state.players) return null;
    const out = {};
    let dirty = false;
    for (const [dev, t] of this.polled) {
      if (now - t >= POLL_LIVE_MS || !this.state.players[dev]) continue;
      out[dev] = t;
      const was = this.leaseSaved.get(dev);
      if (was === undefined || Math.abs(t - was) >= LEASE_SAVE_MS) dirty = true;
    }
    if (!dirty) return null;
    this.leaseSaved = new Map(Object.entries(out));
    return out;
  }

  get idleMs() {
    const n = Number(this.env && this.env.IDLE_MS);
    return Number.isFinite(n) && n >= 1000 ? n : IDLE_MS;
  }

  get botIdleMs() {
    const n = Number(this.env && this.env.BOT_IDLE_MS);
    return Number.isFinite(n) && n >= 1000 ? n : BOT_IDLE_MS;
  }

  // lastActive is written at least this often (a tenth of the idle limit when that is shorter, for tests)
  get metaEveryMs() {
    return Math.min(META_SAVE_MS, Math.floor(this.idleMs / 10));
  }

  // Bots run only while a human was active in the last BOT_IDLE_MS.
  botsAwake(now) {
    return !!this.meta && now - this.meta.lastActive < this.botIdleMs;
  }

  // ---------- creation (called over RPC by the Worker; never reachable from the outside) ----------

  async init(code, keyHash, intro = null) {
    try {
      if (this.meta) return false;
      const now = Date.now();
      this.meta = { code, keyHash, created: now, lastActive: now };
      this.state = createGame(DATA, { intro, now });
      this.metaSavedActive = now;
      await this.ctx.storage.put({ meta: this.meta, state: JSON.stringify(this.state) });
      await this.schedule(now);
      return true;
    } catch (e) {
      this.meta = null;
      return false;
    }
  }

  // ---------- HTTP entry ----------

  async fetch(request) {
    try {
      const url = new URL(request.url);
      const m = ROUTE.exec(url.pathname);
      if (!m || !this.meta) return json({ ok: false, reason: 'No such room.' }, 404);
      switch (m[2]) {
        case 'ws': return await this.upgrade(request, url);
        case 'msg': return await this.postMsg(request);
        case 'poll': return await this.poll(request, url);
        case 'info': return json({
          ok: true, exists: true, phase: this.state.phase, step: this.state.step,
          ...(this.state.ended ? { ended: true } : {}),
          bots: !!(this.state.bots && this.state.bots.on), players: Object.keys(this.state.players).length,
          deals: this.state.deals.length, idleMs: Math.max(0, Date.now() - this.meta.lastActive),
        });
        default: return json({ ok: false, reason: 'Not found.' }, 404);
      }
    } catch (e) {
      return json({ ok: false, reason: 'Something went wrong. Try again.' }, 500);
    }
  }

  async upgrade(request, url) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return json({ ok: false, reason: 'Use a WebSocket.' }, 426);
    }
    const dev = url.searchParams.get('dev');
    if (!isDev(dev)) return json({ ok: false, reason: 'Bad device id.' }, 400);
    // the presenter key: the `dfk.<key>` subprotocol (shared/client.js), or ?key= from old pages and tools
    const protos = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map((p) => p.trim()).filter(Boolean);
    const kp = protos.find((p) => p.startsWith(KEY_PROTO));
    const key = kp ? kp.slice(KEY_PROTO.length) : url.searchParams.get('key');
    let admin = false;
    if (key) {
      if (!(await keyMatches(key, this.meta.keyHash))) return json({ ok: false, reason: 'Not allowed.' }, 403);
      admin = true;
    }
    const now = Date.now();
    const ip = ipOf(request);
    if (!this.makeRoomFor(dev, admin, now)) return json({ ok: false, reason: 'Room is busy.' }, 503);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [dev]);
    server.serializeAttachment({ dev, admin, ip, at: now });
    this.touch(now);
    if (this.syncConnected(now)) await this.commit(now);
    this.sendView(server, { dev, admin }, true);
    // a browser that offered subprotocols needs one of them back, or it drops the socket
    const headers = protos.length ? { 'Sec-WebSocket-Protocol': protos.includes('df') ? 'df' : protos[0] } : undefined;
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  // Is there a socket slot for this device? Closes its own oldest sockets past DEV_SOCKETS, and in a full room the
  // oldest socket that never joined (a script opening sockets without playing), so neither the presenter nor a real
  // phone is shut out. The presenter also has ADMIN_SLOTS of its own.
  makeRoomFor(dev, admin, now) {
    const shut = (ws, why) => {
      try { ws.close(4000, why); } catch (e) { /* ignore */ }
      this.sent.delete(ws);
      this.wsSeen.delete(ws);
    };
    const attOf = (ws) => { try { return ws.deserializeAttachment() || {}; } catch (e) { return {}; } };
    const mine = this.ctx.getWebSockets(dev).filter((ws) => ws.readyState === 1 && !!attOf(ws).admin === admin)
      .sort((a, b) => (attOf(a).at || 0) - (attOf(b).at || 0));
    while (mine.length >= DEV_SOCKETS) shut(mine.shift(), 'replaced');
    const open = this.ctx.getWebSockets().filter((ws) => ws.readyState === 1);
    if (open.length < (admin ? MAX_SOCKETS + ADMIN_SLOTS : MAX_SOCKETS)) return true;
    // full: a guest is a player socket whose device is not in the game (no seat, no drill answer) after GUEST_GRACE_MS
    const players = (this.state && this.state.players) || {};
    const drills = (this.state && this.state.drills) || {};
    const guests = [];
    const perIp = new Map();
    for (const ws of open) {
      const att = attOf(ws);
      if (!att.dev || att.admin || players[att.dev] || drills[att.dev]) continue;
      if (Number.isFinite(att.at) && now - att.at < GUEST_GRACE_MS) continue;
      const ip = att.ip || 'local';
      guests.push({ ws, at: att.at || 0, ip });
      perIp.set(ip, (perIp.get(ip) || 0) + 1);
    }
    if (!guests.length) return false;
    // the IP holding the most guest sockets first (a flood comes from one place), then the oldest
    guests.sort((a, b) => (perIp.get(b.ip) - perIp.get(a.ip)) || (a.at - b.at));
    shut(guests[0].ws, 'busy');
    return true;
  }

  // ---------- Hibernation API handlers ----------

  async webSocketMessage(ws, data) {
    try {
      if (typeof data !== 'string' || data.length > MAX_BYTES) return;   // binary or oversized: ignore
      this.wsSeen.set(ws, Date.now());
      if (data === 'ping') { ws.send('pong'); return; }
      let msg;
      try { msg = JSON.parse(data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      const att = ws.deserializeAttachment() || {};
      if (!isDev(att.dev)) return;
      const rid = typeof msg.rid === 'string' || typeof msg.rid === 'number' ? msg.rid : undefined;
      delete msg.rid;
      delete msg.key;
      const now = Date.now();
      let res;
      if (!att.admin && this.limited(att.dev, now)) res = { ok: false, reason: 'Slow down.' };
      else res = await this.apply(msg, att.dev, att.admin, now, att.ip || 'local');
      if (rid !== undefined) ws.send(JSON.stringify({ t: 'ack', rid, ok: !!res.ok, reason: res.reason || '' }));
    } catch (e) { /* never throw out of a handler */ }
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code && code !== 1005 && code !== 1006 ? code : 1000, 'bye'); } catch (e) { /* already closed */ }
    await this.dropSocket(ws);
  }

  async webSocketError(ws) {
    await this.dropSocket(ws);
  }

  async dropSocket(ws) {
    try {
      this.sent.delete(ws);
      this.wsSeen.delete(ws);
      if (!this.meta) return;
      const now = Date.now();
      if (this.syncConnected(now, ws)) await this.commit(now);
    } catch (e) { /* ignore */ }
  }

  // ---------- applying a message (one path for sockets and POST) ----------

  limited(dev, now) {
    let r = this.rate.get(dev);
    if (!r || now - r.t > RATE_WINDOW_MS) { r = { t: now, n: 0 }; this.rate.set(dev, r); if (this.rate.size > 2000) this.rate.clear(); }
    r.n += 1;
    return r.n > RATE_MAX;
  }

  // A new player from this IP? One token per new player; the bucket refills JOIN_PER_SEC a second.
  joinTokens(ip, now) {
    const burst = Math.max(1, Number(this.env && this.env.JOIN_BURST) || JOIN_BURST);
    const rate = Math.max(0.01, Number(this.env && this.env.JOIN_PER_SEC) || JOIN_PER_SEC);
    let b = this.joinGate.get(ip);
    if (!b) { b = { tokens: burst, t: now }; this.joinGate.set(ip, b); if (this.joinGate.size > 5000) this.joinGate.clear(); }
    b.tokens = Math.min(burst, b.tokens + ((now - b.t) / 1000) * rate);
    b.t = now;
    return b;
  }

  async apply(msg, dev, admin, now, ip = 'local') {
    try {
      if (!this.meta || !this.state) return { ok: false, reason: 'No such room.' };
      if (typeof msg.t !== 'string') return { ok: false, reason: 'Something went wrong. Try again.' };
      if (msg.t === 'admin' && !admin) return { ok: false, reason: 'Not allowed.' };
      msg.dev = dev;                      // the connection decides who is speaking, never the message
      this.touch(now);
      // a new device costs a token from its IP's bucket: a new player, or a drill answer from a device that is
      // neither a player nor already in the drill (one script with made-up ids cannot flood the drill board)
      const newPlayer = !admin && msg.t === 'join' && !this.state.players[dev];
      const newDriller = !admin && msg.t === 'drill' && !this.state.players[dev] && !this.state.drills[dev];
      // a guest's polls keep no lease (poll()): one that joins now starts its lease from its last poll
      if ((newPlayer || newDriller) && !this.polled.has(dev) && this.pollers.has(dev)) this.polled.set(dev, this.pollers.get(dev));
      let gate = null;
      const cold = this.state.coldOpen;
      const newVoter = cold && msg.t === 'coldOpenVote' && !Object.hasOwn(cold.votes, dev);
      if (newPlayer || newDriller || newVoter) {
        gate = this.joinTokens(ip, now);
        if (gate.tokens < 1) return { ok: false, reason: 'Lots of phones joining. Try again in a moment.' };
      }
      const start = this.state;
      this.syncConnected(now);            // a silent socket (locked phone) must not hold up this message's vote
      const before = this.state;
      const r = handle(before, msg, now);
      this.state = r.state;
      if (gate && r.ok && ((newVoter && Object.hasOwn(this.state.coldOpen.votes, dev)) || this.state.players[dev] || (newDriller && this.state.drills[dev]))) gate.tokens -= 1;
      if (this.state !== start) await this.commit(now);
      else await this.schedule(now);      // e.g. wakes sleeping practice bots
      return { ok: !!r.ok, reason: r.reason || '' };
    } catch (e) {
      return { ok: false, reason: 'Something went wrong. Try again.' };
    }
  }

  // ---------- fallback transport ----------

  async readAuth(dev, key) {
    if (!isDev(dev)) return { err: json({ ok: false, reason: 'Bad device id.' }, 400) };
    if (key) {
      if (!(await keyMatches(key, this.meta.keyHash))) return { err: json({ ok: false, reason: 'Not allowed.' }, 403) };
      return { admin: true };
    }
    return { admin: false };
  }

  async postMsg(request) {
    // never buffer a big body: the declared length is checked first, then the read stops once it passes MAX_BYTES
    const text = await readCapped(request, MAX_BYTES);
    if (text === null) return json({ ok: false, reason: 'Too big.' }, 413);
    let body;
    try { body = JSON.parse(text); } catch (e) { return json({ ok: false, reason: 'Bad message.' }, 400); }
    if (!body || typeof body !== 'object' || !body.msg || typeof body.msg !== 'object' || Array.isArray(body.msg)) {
      return json({ ok: false, reason: 'Bad message.' }, 400);
    }
    const a = await this.readAuth(body.dev, body.key);
    if (a.err) return a.err;
    const now = Date.now();
    const msg = body.msg;
    delete msg.rid;
    delete msg.key;
    if (!a.admin && this.limited(body.dev, now)) return json({ ok: false, reason: 'Slow down.', v: this.state.seq });
    // A join over POST needs a live channel first (an open socket or a running long-poll), like every real
    // phone has by the time someone taps a group. A script inventing device ids gets nowhere with bare POSTs.
    // A drill answer from a device the room does not know yet (not a player, not in the drill) is gated the same way.
    const newDev = !this.state.players[body.dev] && !(msg.t === 'drill' && this.state.drills[body.dev]);
    if (!a.admin && (msg.t === 'join' || msg.t === 'drill' || msg.t === 'coldOpenVote') && newDev && !this.hasChannel(body.dev, now)) {
      return json({ ok: false, reason: 'Still connecting. Try again.', v: this.state.seq });
    }
    this.noteLive(body.dev, now);
    if (this.syncConnected(now)) await this.commit(now);
    const res = await this.apply(msg, body.dev, a.admin, now, ipOf(request));
    return json({ ok: res.ok, reason: res.reason, v: this.state.seq });
  }

  async poll(request, url) {
    const dev = url.searchParams.get('dev');
    // the presenter key comes in the x-df-key header (shared/client.js); ?key= still works for old pages and tools
    const a = await this.readAuth(dev, request.headers.get('x-df-key') || url.searchParams.get('key'));
    if (a.err) return a.err;
    const vParam = url.searchParams.get('v');
    const v = vParam === null || vParam === '' ? NaN : Number(vParam);
    let now = Date.now();
    // A guest (not the presenter, no seat, no drill answer) costs the room as little as possible: it is no player,
    // so it needs no lease, no connected check and no remembered view (a flood of made-up ids must not grow them).
    const inGame = () => a.admin || !!this.state.players[dev] || !!this.state.drills[dev];
    // a poll is a live channel, not a human: like a socket ping it keeps the room (alarm()), but never wakes bots
    if (inGame()) this.noteLive(dev, now);
    this.pollers.set(dev, now);
    if (this.pollers.size > 2000) this.pollers.clear();
    if (inGame() && this.syncConnected(now)) await this.commit(now);
    const frame = (j, seq) => new Response(
      '{"ok":true,"v":' + seq + ',' + (j ? '"view":' + j : '"nochange":true') + '}',
      { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } },
    );
    const pk = (a.admin ? 'A:' : '') + dev;
    const note = (sq, k) => { if (inGame() || this.state.coldOpen) this.notePoll(pk, sq, k); };
    let mine;
    let mj;
    let key;
    if (inGame()) {
      mine = a.admin ? presenterView(this.state) : viewFor(this.state, dev);
      mj = JSON.stringify(mine);
      key = contentKey(mj);
    } else {
      const gv = this.guestView(dev);
      mine = { seq: gv.seq };
      mj = gv.j;
      key = gv.key;
    }
    const last = this.pollSent.get(pk);
    // the phone already has this content: it holds v (the view we last gave it) and only seq moved since
    const same = Number.isFinite(v) && (mine.seq === v || (!!last && last.seq === v && last.key === key));
    if (!same) {
      note(mine.seq, key);
      return frame(withNow(mj, now), mine.seq);
    }
    // nothing new for this phone: hold the request until its own view changes, at most 20 s (a few per device)
    let held = this.parkedBy.get(dev) || 0;
    let guests = 0;
    const guest = !inGame();
    for (const w of this.waiters) {
      if (w.dev === dev) held += 1;
      if (w.guest) guests += 1;
    }
    if (held >= DEV_WAITERS) return json({ ok: false, reason: 'Slow down.', v: this.state.seq }, 429);
    // One script holding thousands of polls under made-up ids must not slow the room: past GUEST_WAITERS a guest
    // is parked. A parked poll costs nothing on a change (no view is made for it); it ends after the 20 s hold,
    // or at once when that device joins, and then gets its current view. Players and the presenter always hold.
    const park = guest && guests >= GUEST_WAITERS;
    const waiter = { dev, admin: a.admin, guest, drillOpen: this.state.drillOpen, choice: this.state.coldOpen?.votes[dev], stage: this.state.coldOpen?.stage, v, key, resolve: null };
    const set = park ? this.parked : this.waiters;
    let aborted = false;
    if (park) this.parkedBy.set(dev, held + 1);
    let got = await new Promise((resolve) => {
      waiter.resolve = resolve;
      set.add(waiter);
      const t = setTimeout(() => resolve(null), park ? PARK_MS + Math.floor(Math.random() * PARK_MS) : POLL_HOLD_MS);
      try {
        request.signal.addEventListener('abort', () => { aborted = true; clearTimeout(t); resolve(null); });
      } catch (e) { /* no signal: the 20 s hold ends it */ }
    });
    set.delete(waiter);
    if (park) {
      const n = (this.parkedBy.get(dev) || 1) - 1;
      if (n > 0) this.parkedBy.set(dev, n); else this.parkedBy.delete(dev);
    }
    now = Date.now();
    if (park && !aborted && this.state) {
      if (inGame()) {
        const view = viewFor(this.state, dev);
        const j = JSON.stringify(view);
        const k = contentKey(j);
        got = k === key ? null : { json: withNow(j, now), seq: view.seq, key: k };
      } else {
        const gv = this.guestView(dev);
        got = gv.key === key ? null : { json: withNow(gv.j, now), seq: gv.seq, key: gv.key };
      }
    }
    if (aborted) {
      // the phone hung up: keep it connected for 5 more seconds in case it is just re-polling
      if (this.state && inGame()) this.noteLive(dev, now - POLL_LIVE_MS + 5000);
      try { await this.schedule(now); } catch (e) { /* ignore */ }
      return new Response(null, { status: 204 });
    }
    if (!this.meta || !this.state) return json({ ok: false, reason: 'No such room.' }, 404);
    if (inGame()) this.noteLive(dev, now);
    this.pollers.set(dev, now);
    if (got) { note(got.seq, got.key); return frame(got.json, got.seq); }
    return frame(null, this.state.seq);
  }

  // The view of a device that is not in the game (no seat, no drill answer, not the presenter) is the same for
  // every such device (engine viewFor reads nothing else of it), so it is made once per state.
  guestView(dev) {
    if (this.state.coldOpen && Object.hasOwn(this.state.coldOpen.votes, dev)) {
      const view = viewFor(this.state, dev);
      const j = JSON.stringify(view);
      return { j, seq: view.seq, key: contentKey(j) };
    }
    if (!this.gv || this.gv.state !== this.state) {
      const view = viewFor(this.state, '');
      const j = JSON.stringify(view);
      this.gv = { state: this.state, j, seq: view.seq, key: contentKey(j) };
    }
    return this.gv;
  }

  notePoll(pk, seq, key) {
    if (this.pollSent.size > 2000 && !this.pollSent.has(pk)) this.pollSent.clear();
    this.pollSent.set(pk, { seq, key });
  }

  // Is any channel still live: a socket that pinged lately, a held long-poll, or a poll in the last 30 s?
  anyChannelLive(now) {
    if (this.waiters.size) return true;
    for (const [, t] of this.pollers) if (now - t < POLL_LIVE_MS) return true;
    return this.ctx.getWebSockets().some((ws) => {
      const t = ws.readyState === 1 ? this.lastSeen(ws) : null;
      return t !== null && now - t < SOCKET_STALE_MS;
    });
  }

  // Is this device live through the fallback (a held long-poll, or a poll or POST in the last 30 s)?
  liveByPoll(dev, now) {
    for (const w of this.waiters) if (w.dev === dev) return true;
    const t = this.polled.get(dev);
    return t !== undefined && now - t < POLL_LIVE_MS;
  }

  // A phone that roamed or left a tab behind can keep an old socket open but silent while a newer channel keeps
  // it connected. Close those (player sockets only, never the projector) so they stop counting anywhere.
  closeStale(now) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      let att = null;
      try { att = ws.deserializeAttachment(); } catch (e) { continue; }
      if (!att || !att.dev || att.admin) continue;
      const t = this.lastSeen(ws, att);
      if (t === null || now - t < SOCKET_STALE_MS) continue;
      const other = this.ctx.getWebSockets(att.dev).some((o) => o !== ws && this.socketLive(o, now));
      if (!other && !this.liveByPoll(att.dev, now)) continue;   // its only channel: the client's own timer handles it
      try { ws.close(4000, 'stale'); } catch (e) { /* ignore */ }
      this.sent.delete(ws);
      this.wsSeen.delete(ws);
    }
  }

  // ---------- connection tracking ----------

  // Does this device have a live channel of its own: an open socket, or a long-poll now or in the last 30 s?
  hasChannel(dev, now) {
    for (const ws of this.ctx.getWebSockets(dev)) if (this.socketLive(ws, now)) return true;
    for (const w of this.waiters) if (w.dev === dev) return true;
    if (this.parkedBy.has(dev)) return true;
    const t = this.pollers.get(dev);
    return t !== undefined && now - t < POLL_LIVE_MS;
  }

  // When this socket was last heard from: its last message, its last auto-answered ping, or when it opened.
  // null when nothing is known (an old socket and no ping support): it is then trusted while open.
  lastSeen(ws, att) {
    if (att === undefined) { try { att = ws.deserializeAttachment(); } catch (e) { att = null; } }
    let t = this.wsSeen.get(ws) || 0;
    if (att && Number.isFinite(att.at)) t = Math.max(t, att.at);
    try {
      const d = this.ctx.getWebSocketAutoResponseTimestamp && this.ctx.getWebSocketAutoResponseTimestamp(ws);
      if (d) t = Math.max(t, +d);
    } catch (e) { /* not supported */ }
    return t > 0 ? t : null;
  }

  // Open and heard from in the last SOCKET_STALE_MS (phones ping every 15 s).
  socketLive(ws, now, att) {
    if (ws.readyState !== 1) return false;
    const t = this.lastSeen(ws, att);
    return t === null || now - t < SOCKET_STALE_MS;
  }

  liveDevs(now, exclude) {
    const live = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude || ws.readyState !== 1) continue;
      try {
        const att = ws.deserializeAttachment();
        if (att && att.dev && this.socketLive(ws, now, att)) live.add(att.dev);
      } catch (e) { /* skip */ }
    }
    for (const w of this.waiters) live.add(w.dev);
    for (const [dev, t] of this.polled) {
      if (now - t < POLL_LIVE_MS) live.add(dev); else this.polled.delete(dev);
    }
    return live;
  }

  // Mark every player connected or not. Returns true if the state changed.
  syncConnected(now, exclude) {
    if (!this.state) return false;
    this.closeStale(now);
    const live = this.liveDevs(now, exclude);
    if (this.restartVoters.size) {
      const open = new Set(this.state.ballots.filter((b) => b.status === 'open' && b.expiresAt > now).map((b) => b.id));
      for (const [dev, ballot] of this.restartVoters) {
        if (live.has(dev) || !open.has(ballot)) this.restartVoters.delete(dev);
        else live.add(dev);
      }
    }
    // one batch: votes are decided on the final picture, never one phone at a time (engine setConnectedMany)
    const s = setConnectedMany(this.state, live, now);
    if (s === this.state) return false;
    this.state = s;
    return true;
  }

  touch(now) {
    if (!this.meta) return;
    this.meta.lastActive = now;
    // keep the saved lastActive fresh: after an eviction the room reloads it, and the idle check trusts it
    if (now - this.metaSavedActive >= this.metaEveryMs) {
      this.metaSavedActive = now;
      try { this.ctx.storage.put('meta', { ...this.meta }).catch(() => { /* retried on the next touch */ }); } catch (e) { /* ignore */ }
    }
  }

  // When must the room wake to notice a silent socket? Only while players are joining or dealing and a human was
  // active lately; a socket that keeps pinging just pushes this out again.
  staleCheckAt(now) {
    if (!this.state || (this.state.phase !== 'join' && this.state.phase !== 'deal') || !this.botsAwake(now)) return null;
    // one deadline per device, from its freshest socket: an old silent socket next to a live one is not a deadline
    const fresh = new Map();   // dev -> newest lastSeen (null: a socket with no time is trusted while open)
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      let att = null;
      try { att = ws.deserializeAttachment(); } catch (e) { continue; }
      if (!att || !att.dev || att.admin) continue;
      const t = this.lastSeen(ws, att);
      if (fresh.has(att.dev) && fresh.get(att.dev) === null) continue;
      fresh.set(att.dev, t === null ? null : Math.max(t, fresh.get(att.dev) || 0));
    }
    let at = null;
    for (const [dev, t] of fresh) {
      if (t === null) continue;
      const p = this.state.players[dev];
      if (!p || p.connected === false) continue;
      let due = t + SOCKET_STALE_MS + 250;
      if (due <= now) {
        // never a time in the past: a poll keeps this device (its own 30 s timer covers it), otherwise check soon
        if (this.liveByPoll(dev, now)) continue;
        due = now + 1000;
      }
      if (at === null || due < at) at = due;
    }
    return at;
  }

  // ---------- views ----------

  sendView(ws, att, force) {
    try {
      if (ws.readyState !== 1) return;
      const view = att.admin ? presenterView(this.state) : viewFor(this.state, att.dev);
      const j = JSON.stringify(view);
      const key = contentKey(j);
      if (!force && this.sent.get(ws) === key) return;
      this.sent.set(ws, key);
      ws.send('{"t":"view","view":' + withNow(j, Date.now()) + '}');
    } catch (e) { /* a dead socket is cleaned up by its close event */ }
  }

  scheduleBroadcast() {
    if (this.bTimer) return;
    this.bTimer = setTimeout(() => {
      this.bTimer = null;
      try { this.broadcast(); } catch (e) { /* ignore */ }
    }, DEBOUNCE_MS);
  }

  broadcast() {
    if (!this.state) return;
    for (const ws of this.ctx.getWebSockets()) {
      let att = null;
      try { att = ws.deserializeAttachment(); } catch (e) { /* skip */ }
      if (att && att.dev) this.sendView(ws, att, false);
    }
    if (this.waiters.size) {
      const now = Date.now();
      const made = new Map();   // one view per device and role, however many polls it holds
      for (const w of [...this.waiters]) {
        const pk = (w.admin ? 'A:' : '') + w.dev;
        let v = made.get(pk);
        if (!v) {
          if (w.guest && !this.state.players[w.dev] && !this.state.drills[w.dev]) {
            v = this.guestView(w.dev);
          } else {
            const view = w.admin ? presenterView(this.state) : viewFor(this.state, w.dev);
            const j = JSON.stringify(view);
            v = { j, seq: view.seq, key: contentKey(j) };
          }
          made.set(pk, v);
        }
        if (v.key !== w.key) w.resolve({ json: withNow(v.j, now), seq: v.seq, key: v.key });
      }
    }
    // A parked guest also needs the shared drill reveal and sign-off as soon as they happen.
    for (const w of [...this.parked]) {
      if (w.drillOpen !== this.state.drillOpen || w.stage !== this.state.coldOpen?.stage || w.choice !== this.state.coldOpen?.votes[w.dev] || this.state.ended || this.state.drillRevealed || this.state.players[w.dev] || this.state.drills[w.dev]) w.resolve(null);
    }
  }

  // ---------- persistence and alarms ----------

  async commit(now) {
    if (!this.meta) return;
    const leases = this.leasesToSave(now);
    await this.ctx.storage.put(leases ? { state: JSON.stringify(this.state), leases } : { state: JSON.stringify(this.state) });
    this.scheduleBroadcast();
    await this.schedule(now);
  }

  async schedule(now) {
    if (!this.meta || !this.state) return;
    let at = this.meta.lastActive + this.idleMs;
    const eng = nextAlarm(this.state, { bots: this.botsAwake(now) });
    if (eng !== null && eng < at) at = eng;
    // a lease ending only matters for a seated, connected player (the alarm marks it disconnected). The presenter's
    // own long-poll is no player: counting it woke an idle room every 20 s for as long as a projector stayed open.
    // Rounded up to a whole second, so phones that leave together share one alarm.
    for (const [dev, t] of this.polled) {
      const p = this.state.players[dev];
      if (!p || p.connected === false) continue;
      at = Math.min(at, Math.ceil((t + POLL_LIVE_MS + 250) / 1000) * 1000);
    }
    const stale = this.staleCheckAt(now);
    if (stale !== null) at = Math.min(at, stale);
    at = Math.max(at, now + 25);
    if (at !== this.alarmAt) {
      this.alarmAt = at;
      await this.ctx.storage.setAlarm(at);
    }
  }

  async alarm() {
    const now = Date.now();
    this.alarmAt = null;
    try {
      if (!this.meta || !this.state) return;
      if (now - this.meta.lastActive >= this.idleMs) {
        // a socket that still pings or a page still long-polling (a projector or phone left open) keeps the room:
        // only a quiet room is wiped
        if (!this.anyChannelLive(now)) { await this.expire(); return; }
        this.touch(now);
      }
      const before = this.state;
      const opts = { bots: this.botsAwake(now) };
      const botDue = botsDue(this.state, now, opts);
      let s = tick(this.state, now, opts);
      if (botDue) {
        const rng = makeRng(now);
        for (const m of botStep(s, now, rng)) s = handle(s, m, now).state;
        for (const m of humanTeamBotMsgs(s, now, rng)) s = handle(s, m, now).state;
      }
      this.state = s;
      const live = this.syncConnected(now);
      if (this.state !== before || live) await this.commit(now);
    } catch (e) { /* fall through to reschedule */ }
    try {
      // an alarm that is already due after running would loop: push it out a second
      const eng = this.state ? nextAlarm(this.state, { bots: this.botsAwake(now) }) : null;
      await this.schedule(eng !== null && eng <= now ? now + 1000 : now);
    } catch (e) { /* ignore */ }
  }

  // 12 hours idle: close everyone and wipe the room.
  async expire() {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.close(4001, 'expired'); } catch (e) { /* ignore */ }
    }
    for (const w of [...this.waiters]) w.resolve(null);
    for (const w of [...this.parked]) w.resolve(null);
    this.meta = null;
    this.state = null;
    this.alarmAt = null;
    this.sent.clear();
    this.wsSeen.clear();
    this.polled.clear();
    this.leaseSaved.clear();
    this.restartVoters.clear();
    this.pollers.clear();
    this.pollSent.clear();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
