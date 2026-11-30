// THE DEAL FLOOR: load test (SPEC section 7).
//   node tools/loadtest.mjs [--url http://localhost:8787] [--phones 45] [--poll 3]
// Creates a room and plays one full game with the real shared/client.js:
//   45 WebSocket phones + 3 long-poll phones + 1 presenter, 12 groups, joins, picks, proposals, team votes,
//   investigations, reveal, mirrors, drill and wrap. Also drops sockets mid-game (they must come back),
//   sends junk (the room must shrug it off) and checks that phones cannot use admin messages.
// PASS needs: no errors, every phone back on the wrap screen, drill answers from nearly every phone,
// and p95 view latency under 500 ms. Run it against `npx wrangler dev --port 8787` (or the deployed URL).
import { connect, createRoom } from '../shared/client.js';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const URL_BASE = String(arg('url', 'http://localhost:8787')).replace(/\/+$/, '');
const N_WS = Number(arg('phones', 45));
const N_POLL = Number(arg('poll', 3));
const P95_LIMIT_MS = 500;
const GROUPS = 12;

const t0 = performance.now();
const stamp = () => ((performance.now() - t0) / 1000).toFixed(1).padStart(5) + 's';
const log = (...a) => console.log(stamp(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const fail = (msg) => { errors.push(msg); console.log(stamp(), 'ERROR', msg); };
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Remember every real socket so the test can cut some of them.
const sockets = new Map();   // dev -> WebSocket
class TrackedWS extends WebSocket {
  constructor(url, ...rest) {
    super(url, ...rest);
    try { sockets.set(new globalThis.URL(url).searchParams.get('dev'), this); } catch (e) { /* ignore */ }
  }
}

const samples = { join: [], step: [] };
const NETWORK_BAD = /No connection|Something went wrong|Closed|Too big|Slow down|Not allowed/;

class Phone {
  constructor(i, poll) {
    this.i = i;
    this.poll = poll;
    this.dev = (poll ? 'lp' : 'ws') + String(i).padStart(3, '0') + 'x';
    this.grp = (i % GROUPS) + 1;
    this.view = null;
    this.status = null;
    this.joinSentAt = null;
    this.lastPropose = 0;
    this.drilled = false;
    this.investigated = false;
    this.stepSeenAt = {};
    this.views = 0;
    this.upEver = false;
    this.busy = false;
    this.conn = connect({
      room: ROOM, dev: this.dev, base: URL_BASE,
      WebSocket: poll ? null : TrackedWS,
      onState: (v) => this.onView(v),
      onStatus: (s) => { this.status = s; if (s === 'up') this.upEver = true; },
      onGone: (r) => fail(this.dev + ' room gone: ' + r),
    });
  }

  async send(msg) {
    const res = await this.conn.send(msg);
    if (!res.ok && NETWORK_BAD.test(res.reason || '')) fail(this.dev + ' send ' + msg.t + ': ' + res.reason);
    return res;
  }

  onView(v) {
    this.view = v;
    this.views += 1;
    if (!(v.step in this.stepSeenAt)) this.stepSeenAt[v.step] = performance.now();
    if (this.joinSentAt && v.me) {
      samples.join.push(performance.now() - this.joinSentAt);
      this.joinSentAt = null;
    }
    if (v.team && v.team.members && v.floor && v.me === null) fail(this.dev + ' inconsistent view');
    if (v.teams || v.deals || v.events) fail(this.dev + ' got presenter data on a phone');
    this.react().catch((e) => fail(this.dev + ' react: ' + e.message));
  }

  async react() {
    if (this.busy || !this.view) return;
    const v = this.view;
    this.busy = true;
    try {
      if (v.phase === 'drill' && v.drill?.stage === 'open' && !this.drilled) {
        this.drilled = true;
        const picks = {};
        for (const k of ['acquire', 'merge', 'ally']) picks[k] = { pro: Math.floor(Math.random() * 4), con: Math.floor(Math.random() * 4) };
        await sleep(Math.random() * 400);
        await this.send({ t: 'drill', picks, final: pick(['acquire', 'merge', 'ally']) });
        return;
      }
      if (v.screen === 'group' && !this.joinSentAt && (v.phase === 'join' || v.phase === 'deal')) {
        this.joinSentAt = performance.now();
        const r = await this.send({ t: 'join', grp: this.grp });
        if (!r.ok) this.joinSentAt = null;
        return;
      }
      if (v.screen === 'pick' && v.pick) {
        const free = v.pick.companies.filter((c) => !c.taken);
        if (free.length) await this.send({ t: 'claim', co: pick(free).co });
        return;
      }
      if (v.screen === 'vote' && v.vote) {
        await sleep(100 + Math.random() * 500);
        await this.send({ t: 'vote', ballot: v.vote.id, yes: Math.random() < 0.85 });
        return;
      }
      if (v.phase === 'deal' && v.me && v.me.roles.includes('dd') && !this.investigated && v.team && v.team.co) {
        this.investigated = true;
        const others = v.floor && v.floor.targets ? v.floor.targets.map((t) => t.co) : [];
        if (others.length) await this.send({ t: 'investigate', co: pick(others) });
      }
      if (v.screen === 'floor' && v.floor && v.floor.canPropose && performance.now() - this.lastPropose > 2500 && Math.random() < 0.35) {
        const targets = v.floor.targets.filter((t) => t.kinds && t.kinds.length);
        if (targets.length) {
          this.lastPropose = performance.now();
          const t = pick(targets);
          await this.send({ t: 'propose', to: t.co, kind: pick(t.kinds) });
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

let ROOM = null;
let KEY = null;
const phones = [];
let presView = null;
let presStatus = null;
let presenter = null;

async function waitFor(label, fn, ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (fn()) return true;
    await sleep(50);
  }
  fail('timeout waiting for ' + label);
  return false;
}

async function adminStep(step) {
  const startedAt = performance.now();
  const res = await presenter.admin({ op: 'step', step });
  if (!res.ok) fail('admin step ' + step + ': ' + res.reason);
  await waitFor('all phones on step ' + step, () => phones.every((p) => p.view && p.view.step === step), 8000);
  for (const p of phones) if (p.stepSeenAt[step] && p.stepSeenAt[step] >= startedAt) samples.step.push(p.stepSeenAt[step] - startedAt);
}

function pct(arr, q) {
  if (!arr.length) return NaN;
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * a.length))];
}
const ms = (x) => (Number.isFinite(x) ? Math.round(x) + ' ms' : 'n/a');

async function junkTest() {
  // 1) raw socket junk: binary, huge, not JSON, wrong shapes, then a normal message must still work
  const ws = new WebSocket(URL_BASE.replace(/^http/, 'ws') + '/api/room/' + ROOM + '/ws?dev=junk001');
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('junk socket failed')); setTimeout(() => rej(new Error('junk socket timeout')), 5000); });
  ws.send(new Uint8Array([1, 2, 3]));
  ws.send('x'.repeat(20000));
  ws.send('not json');
  ws.send('null');
  ws.send('[1,2,3]');
  ws.send(JSON.stringify({ t: 123 }));
  ws.send(JSON.stringify({ t: 'join', grp: 'abc', dev: 'someone-else' }));
  ws.send(JSON.stringify({ t: 'admin', op: 'reset' }));            // not the presenter: must be refused
  ws.send(JSON.stringify({ t: 'join', grp: 99 }));
  ws.send(JSON.stringify({ t: '__proto__', dev: '__proto__' }));
  await sleep(300);
  ws.close();
  // 2) POST junk: never a 500
  const bad = ['', 'not json', '{}', '{"dev":"junk002"}', '{"dev":"junk002","msg":[]}', '{"dev":"bot-1-1","msg":{"t":"join","grp":1}}',
    JSON.stringify({ dev: 'junk002', msg: { t: 'x'.repeat(9000) } })];
  for (const body of bad) {
    const r = await fetch(URL_BASE + '/api/room/' + ROOM + '/msg', { method: 'POST', body });
    if (r.status >= 500) fail('POST junk gave ' + r.status);
    await r.text();
  }
  const wrongKey = await fetch(URL_BASE + '/api/room/' + ROOM + '/msg', {
    method: 'POST', body: JSON.stringify({ dev: 'junk003', key: 'nope', msg: { t: 'admin', op: 'reset' } }),
  });
  if (wrongKey.status !== 403) fail('wrong admin key was not refused (' + wrongKey.status + ')');
  await wrongKey.text();
  const wsBadKey = new WebSocket(URL_BASE.replace(/^http/, 'ws') + '/api/room/' + ROOM + '/ws?dev=junk004&key=nope');
  const opened = await new Promise((res) => { wsBadKey.onopen = () => res(true); wsBadKey.onerror = () => res(false); wsBadKey.onclose = () => res(false); setTimeout(() => res(false), 4000); });
  if (opened) fail('a socket with a wrong admin key was accepted');
  try { wsBadKey.close(); } catch (e) { /* ignore */ }
  const noRoom = await fetch(URL_BASE + '/api/room/ZZZZ/poll?dev=x1&v=-1');
  if (noRoom.status !== 404) fail('missing room did not give 404 (' + noRoom.status + ')');
  await noRoom.text();
  // the game must still be alive and untouched by the junk
  if (presView && presView.gen !== 1) fail('junk reset the game');
}

async function main() {
  log('Deal Floor load test against', URL_BASE, '(' + N_WS + ' socket phones, ' + N_POLL + ' poll phones, 1 presenter)');
  const made = await createRoom({ base: URL_BASE });
  ROOM = made.room;
  KEY = made.key;
  log('room', ROOM);

  presenter = connect({
    room: ROOM, key: KEY, dev: 'presenter001', base: URL_BASE, WebSocket: TrackedWS,
    onState: (v) => { presView = v; }, onStatus: (s) => { presStatus = s; },
  });
  await waitFor('presenter up', () => presStatus === 'up' && presView, 8000);

  // phones arrive over about 4 seconds, like a class scanning the QR
  for (let i = 0; i < N_WS + N_POLL; i++) {
    const poll = i >= N_WS;
    phones.push(new Phone(poll ? i - N_WS : i, poll));
    if (i % 6 === 5) await sleep(500);
  }
  const allUp = await waitFor('all phones up', () => phones.every((p) => p.status === 'up' && p.view), 15000);
  if (allUp) log('all', phones.length, 'phones connected; modes ws/poll =',
    phones.filter((p) => p.conn.mode === 'ws').length + '/' + phones.filter((p) => p.conn.mode === 'poll').length);
  if (phones.filter((p) => p.conn.mode === 'ws').length !== N_WS) fail('some socket phones fell back to polling');

  // join and pick (the phones do it themselves from their first view)
  await waitFor('all joined', () => phones.every((p) => p.view && p.view.me), 15000);
  await waitFor('every group has a company', () => presView && presView.teams.length === GROUPS && presView.teams.every((t) => t.co), 15000);
  log('joined:', presView.counts.players, 'players in', presView.teams.length, 'groups, all picked a company');

  log('junk test');
  await junkTest();

  // phones must not be able to run admin messages
  const nope = await phones[0].conn.admin({ op: 'step', step: 5 });
  if (nope.ok) fail('a phone was allowed to send an admin message');

  await adminStep(1);
  await adminStep(2);
  await adminStep(3);
  log('deal window open; phones are proposing and voting');

  // cut 8 sockets in the middle of the game: they must reconnect on their own
  await sleep(4000);
  const victims = phones.filter((p) => !p.poll).slice(0, 8);
  const cutAt = performance.now();
  for (const p of victims) { const s = sockets.get(p.dev); if (s) s.close(); }
  await sleep(300);
  const back = await waitFor('cut sockets back up', () => victims.every((p) => p.status === 'up'), 12000);
  if (back) log('8 cut sockets reconnected in', ms(performance.now() - cutAt));

  // 14 companies allow at most 7 deals; give the room up to 25 s to make most of them (not an error if it makes fewer)
  const until = performance.now() + 25000;
  while (presView.deals.length < 6 && performance.now() < until) await sleep(100);
  await sleep(1000);
  log('deals made:', presView.deals.length, '| offers pending:', presView.offers.length, '| ballots decided:',
    presView.recentBallots.length, '| connected:', presView.counts.connected + '/' + presView.counts.players);
  if (presView.deals.length < 1) fail('no deals were made');
  if (presView.counts.connected !== presView.counts.players) fail('presenter sees disconnected players: ' + presView.counts.connected + '/' + presView.counts.players);

  await adminStep(4);
  const rv = await presenter.admin({ op: 'reveal', deal: 'all' });
  if (!rv.ok) fail('reveal: ' + rv.reason);
  await waitFor('all deals revealed', () => presView.deals.every((d) => d.revealed), 5000);
  await adminStep(5);
  await adminStep(6);
  await adminStep(7);
  await presenter.admin({ op: 'drillOpen' });
  const want = Math.floor((N_WS + N_POLL) * 0.95);
  await waitFor('drill answers', () => presView.drill.sent >= want, 15000);
  log('drill answers:', presView.drill.sent, 'of', phones.length);
  await adminStep(8);
  await sleep(500);

  // final checks
  const wrap = phones.filter((p) => p.view.screen === 'wrap' && p.view.wrap).length;
  if (wrap !== phones.length) fail('only ' + wrap + ' of ' + phones.length + ' phones show the wrap screen');
  const stale = phones.filter((p) => p.status !== 'up');
  if (stale.length) fail(stale.length + ' phones are not connected at the end: ' + stale.slice(0, 4).map((p) => p.dev + ' ' + p.status + '/' + p.conn.mode).join(', '));
  if (presView.summary.total < 1) fail('presenter summary has no deals');

  const all = samples.join.concat(samples.step);
  const p50 = pct(all, 0.5), p95 = pct(all, 0.95), mx = Math.max(...all);
  console.log('');
  console.log('views delivered:', phones.reduce((n, p) => n + p.views, 0), '| latency samples:', all.length,
    '(join ' + samples.join.length + ', step change ' + samples.step.length + ')');
  console.log('view latency  p50', ms(p50), ' p95', ms(p95), ' max', ms(mx), ' (limit p95 < ' + P95_LIMIT_MS + ' ms)');
  console.log('join latency  p50', ms(pct(samples.join, 0.5)), ' p95', ms(pct(samples.join, 0.95)));
  console.log('step latency  p50', ms(pct(samples.step, 0.5)), ' p95', ms(pct(samples.step, 0.95)));
  if (!(p95 < P95_LIMIT_MS)) fail('p95 view latency ' + ms(p95) + ' is over ' + P95_LIMIT_MS + ' ms');
  if (all.length < phones.length) fail('too few latency samples');

  for (const p of phones) p.conn.close();
  presenter.close();
  await sleep(200);
}

let code = 1;
try {
  await main();
  code = errors.length ? 1 : 0;
} catch (e) {
  fail('crashed: ' + (e && e.stack ? e.stack : e));
}
console.log('');
if (code === 0) console.log('LOADTEST PASS');
else console.log('LOADTEST FAIL (' + errors.length + ' error' + (errors.length === 1 ? '' : 's') + ')\n  ' + errors.slice(0, 20).join('\n  '));
process.exit(code);
