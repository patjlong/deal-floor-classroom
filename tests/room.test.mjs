// The GameRoom Durable Object (worker/room.js) with a fake runtime: storage, alarms, sockets and the clock are in
// memory, so eviction, hibernation pings and alarms can be played out exactly. `cloudflare:workers` is mapped to a
// tiny stub through a module hook (Node 22).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
const HOOKS = 'export async function resolve(spec, ctx, next) {'
  + " if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(" + JSON.stringify(STUB) + '), shortCircuit: true };'
  + ' return next(spec, ctx); }';
register('data:text/javascript,' + encodeURIComponent(HOOKS));
const { GameRoom, readCapped } = await import('../worker/room.js');

const T0 = 1800000000000;
const realNow = Date.now;
let clock = T0;
// each room test runs on the fake clock; other test files in the same process keep the real one
const rtest = (name, fn) => test(name, async () => {
  Date.now = () => clock;
  try { await fn(); } finally { Date.now = realNow; }
});

function makeStorage() {
  const data = new Map();
  const log = { puts: 0 };
  let alarm = null;
  const copy = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    data, log,
    get alarm() { return alarm; },
    async get(k) { return copy(data.get(k)); },
    put(k, v) {
      log.puts += 1;
      if (typeof k === 'object') for (const [a, b] of Object.entries(k)) data.set(a, copy(b));
      else data.set(k, copy(v));
      return Promise.resolve();
    },
    async setAlarm(t) { alarm = t; },
    async getAlarm() { return alarm; },
    async deleteAlarm() { alarm = null; },
    async deleteAll() { data.clear(); },
  };
}

class FakeWS {
  constructor(att) { this.att = att; this.readyState = 1; this.pingAt = null; this.out = []; }
  deserializeAttachment() { return this.att; }
  serializeAttachment(a) { this.att = a; }
  send(x) { this.out.push(x); }
  close() { this.readyState = 3; }
}
const phone = (dev, at = clock) => new FakeWS({ dev, admin: false, ip: 'school', at });

// A room object over `storage` and `sockets`. Calling boot again with the same storage is an eviction + rebuild.
async function boot(storage, sockets, env = {}) {
  const ctx = {
    storage,
    ready: null,
    getWebSockets: (tag) => sockets.filter((ws) => !tag || (ws.att && ws.att.dev === tag)),
    getWebSocketAutoResponseTimestamp: (ws) => (ws.pingAt ? new Date(ws.pingAt) : null),
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile(fn) { ctx.ready = fn(); return ctx.ready; },
  };
  const room = new GameRoom(ctx, env);
  await ctx.ready;
  return room;
}

const say = (room, ws, msg) => room.webSocketMessage(ws, JSON.stringify(msg));
const admin = (room, msg) => room.apply({ t: 'admin', ...msg }, 'presenter', true, clock);
const PICKS = { acquire: { pro: 0, con: 1 }, merge: { pro: 2, con: 3 }, ally: { pro: 1, con: 0 } };

rtest('room: normal market entry, saved deadline, early finish, reopen and reset', async () => {
  clock = T0;
  const storage = makeStorage();
  let room = await boot(storage, []);
  await room.init('ABCD', 'hash');
  await admin(room, { op: 'step', step: 1 });
  await admin(room, { op: 'step', step: 2 });
  await admin(room, { op: 'step', step: 3 });
  assert.equal(room.state.dealEndsAt, T0 + 600000);

  clock += 10000;
  await admin(room, { op: 'addTime', seconds: -30 });
  clock += 20000;
  room = await boot(storage, []);
  assert.equal(room.state.phase, 'deal');
  assert.equal(room.state.dealEndsAt, T0 + 570000);
  await admin(room, { op: 'step', step: 4 });
  assert.equal(room.state.phase, 'reveal');
  assert.equal(room.state.dealEndsAt, null);
  await admin(room, { op: 'step', step: 3 });
  assert.equal(room.state.dealEndsAt, clock + 600000);
  await admin(room, { op: 'reset' });
  assert.equal(room.state.dealEndsAt, null);
  await admin(room, { op: 'step', step: 3 });
  assert.equal(room.state.dealEndsAt, clock + 600000);
});

rtest('room: an evicted room keeps its real lastActive, so an alarm never wipes a room in use', async () => {
  clock = T0;
  const st = makeStorage();
  const env = { IDLE_MS: '60000' };
  let room = await boot(st, [], env);
  assert.equal(await room.init('ABCD', 'hash'), true);
  clock = T0 + 40000;
  assert.equal((await room.apply({ t: 'join', grp: 1 }, 'p1', false, clock)).ok, true);
  clock = T0 + 45000;
  room = await boot(st, [], env);                 // evicted while quiet, rebuilt from storage
  clock = T0 + 70000;                             // 70 s after creation, 30 s after the last player message
  await room.alarm();
  assert.ok(st.data.get('meta'), 'room still there');
  assert.ok(room.meta && room.state && room.state.players.p1);
  clock = T0 + 40000 + 61000;                     // now truly idle for longer than IDLE_MS, nobody connected
  room = await boot(st, [], env);
  await room.alarm();
  assert.equal(st.data.size, 0);
  assert.equal(room.meta, null);
});

rtest('room: a socket that still pings keeps an idle room; a quiet room is wiped', async () => {
  clock = T0;
  const st = makeStorage();
  const env = { IDLE_MS: '60000' };
  const pres = new FakeWS({ dev: 'pres', admin: true, ip: 'x', at: T0 });
  const sockets = [pres];
  let room = await boot(st, sockets, env);
  await room.init('ABCD', 'hash');
  clock = T0 + 90000;
  pres.pingAt = clock - 5000;                     // the projector tab is open and pinging
  room = await boot(st, sockets, env);
  await room.alarm();
  assert.ok(st.data.get('meta'), 'kept while a socket pings');
  assert.equal(room.meta.lastActive, clock);
  pres.readyState = 3;                            // the tab closed
  clock += 61000;
  room = await boot(st, sockets, env);
  await room.alarm();
  assert.equal(st.data.size, 0);
});

rtest('room: a silent socket (locked phone) stops counting as connected; its team votes without it', async () => {
  clock = T0;
  const st = makeStorage();
  const a = phone('pa', T0);
  const b = phone('pb', T0);
  const sockets = [a, b];
  const room = await boot(st, sockets);
  await room.init('ABCD', 'hash');
  clock = T0 + 1000;
  await say(room, a, { t: 'join', grp: 1 });
  await say(room, b, { t: 'join', grp: 1 });
  await say(room, a, { t: 'claim', co: 'nike' });
  await admin(room, { op: 'phase', phase: 'deal' });
  // the room plans to wake when the quietest phone socket would go stale
  assert.ok(room.alarmAt <= T0 + 1000 + 45000 + 250, 'stale check scheduled: ' + (room.alarmAt - T0));
  clock = T0 + 60000;
  a.pingAt = clock - 5000;                        // A pings every 15 s
  b.pingAt = T0 + 10000;                          // B went silent 50 s ago, socket still open
  await say(room, a, { t: 'propose', to: 'skims', kind: 'contract' });
  assert.equal(room.state.players.pb.connected, false);
  assert.equal(room.state.deals.length, 1, 'the proposal passed on the awake phone alone');
  clock += 1000;
  b.pingAt = clock;                               // B wakes up and pings again
  await room.alarm();
  assert.equal(room.state.players.pb.connected, true);
});

rtest('room: a drill answer from an unknown device needs a live channel and a join token', async () => {
  clock = T0;
  const st = makeStorage();
  const sockets = [];
  const room = await boot(st, sockets, { JOIN_BURST: '2', JOIN_PER_SEC: '0.01' });
  await room.init('ABCD', 'hash');
  await admin(room, { op: 'phase', phase: 'drill' });
  await admin(room, { op: 'drillOpen' });
  const post = async (dev, msg) => (await room.postMsg(new Request('http://x/api/room/ABCD/msg', {
    method: 'POST', body: JSON.stringify({ dev, msg }),
  }))).json();
  const fake = await post('fake1', { t: 'drill', picks: PICKS, final: 'ally' });
  assert.equal(fake.ok, false);
  assert.equal(fake.reason, 'Still connecting. Try again.');
  sockets.push(phone('late1'), phone('late2'), phone('late3'));
  assert.equal((await post('late1', { t: 'drill', picks: PICKS, final: 'ally' })).ok, true);
  assert.equal((await post('late2', { t: 'drill', picks: PICKS, final: 'merge' })).ok, true);
  const third = await post('late3', { t: 'drill', picks: PICKS, final: 'merge' });
  assert.equal(third.ok, false);                   // the IP's bucket is empty
  assert.equal((await post('late1', { t: 'drill', picks: PICKS, final: 'merge' })).ok, true);   // a resend is free
  assert.deepEqual(Object.keys(room.state.drills).sort(), ['late1', 'late2']);
});

rtest('room: practice bots sleep after BOT_IDLE_MS with no human, and wake on the next human message', async () => {
  clock = T0;
  const st = makeStorage();
  const room = await boot(st, [], { BOT_IDLE_MS: '60000' });
  await room.init('ABCD', 'hash');
  await admin(room, { op: 'bots', on: true, groups: 3, seed: 2 });
  assert.ok(room.alarmAt <= clock + 1000);
  clock = T0 + 120000;                            // nobody touched the room for 2 minutes
  const puts = st.log.puts;
  const seq = room.state.seq;
  await room.alarm();
  assert.equal(room.state.seq, seq, 'asleep: the bots did nothing');
  assert.equal(st.log.puts, puts, 'asleep: nothing was written');
  assert.ok(room.alarmAt > clock + 3600000, 'asleep: no bot wake-up is scheduled');
  await admin(room, { op: 'step', step: 0 });       // the presenter is back (a no-op message)
  assert.ok(room.alarmAt <= clock + 3000, 'awake again');
  clock = room.alarmAt;
  await room.alarm();
  assert.ok(room.state.seq > seq, 'the bots play again');
});

// Push the debounced broadcast now (the debounce runs on real timers).
const flush = (room) => { clearTimeout(room.bTimer); room.bTimer = null; room.broadcast(); };
const pollReq = (dev, v, signal) => new Request('http://x/api/room/ABCD/poll?dev=' + dev + (v === undefined ? '' : '&v=' + v), signal ? { signal } : {});

rtest('room: a vote in group 2 sends nothing to a group 5 phone and does not end its held long-poll', async () => {
  clock = T0;
  const st = makeStorage();
  const g2 = [phone('a1'), phone('a2'), phone('a3'), phone('a4')];
  const g5 = phone('e1');
  const sockets = [...g2, g5];
  const room = await boot(st, sockets);
  await room.init('ABCD', 'hash');
  for (const ws of g2) await say(room, ws, { t: 'join', grp: 2 });
  await say(room, g2[0], { t: 'claim', co: 'nike' });
  await say(room, g5, { t: 'join', grp: 5 });
  await say(room, g5, { t: 'claim', co: 'uber' });
  await room.apply({ t: 'join', grp: 5 }, 'e2', false, clock);   // a group 5 teammate on long-poll
  await admin(room, { op: 'phase', phase: 'deal' });
  await say(room, g2[0], { t: 'propose', to: 'skims', kind: 'contract' });
  flush(room);
  // the long-poll phone has its current view, then holds
  const first = await (await room.fetch(pollReq('e2'))).json();
  const ctl = new AbortController();
  let settled = false;
  const held = room.fetch(pollReq('e2', first.v, ctl.signal)).then((r) => { settled = true; return r; });
  await new Promise((r) => setImmediate(r));
  assert.equal(room.waiters.size, 1, 'the poll is held');
  flush(room);                                    // e2 coming online is group 5 news: send it before measuring
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, 'its own view did not change by holding');
  const before = g5.out.length;
  const seq = room.state.seq;
  await say(room, g2[1], { t: 'vote', yes: false });           // 1 yes, 1 no of 4: still open, group 2 only
  assert.ok(room.state.seq > seq, 'the room state moved');
  flush(room);
  await new Promise((r) => setImmediate(r));
  assert.equal(g5.out.length, before, 'no view for a phone whose screen did not change');
  assert.equal(settled, false, 'the held poll stays held');
  assert.equal(room.waiters.size, 1);
  assert.ok(g2[2].out.length > 0, 'group 2 phones do get the vote');
  // a poll that comes back with the old v (seq moved, content did not) is held too
  const ctl2 = new AbortController();
  let settled2 = false;
  const held2 = room.fetch(pollReq('e2', first.v, ctl2.signal)).then((r) => { settled2 = true; return r; });
  await new Promise((r) => setImmediate(r));
  assert.equal(settled2, false);
  // a change that is group 5's own does reach it
  await say(room, g5, { t: 'propose', to: 'waymo', kind: 'contract' });
  flush(room);
  await new Promise((r) => setImmediate(r));
  assert.ok(g5.out.length > before, 'its own team vote is sent');
  const got = await (await held).json();
  assert.ok(got.view && got.view.vote, 'the held poll returns the new vote');
  await (await held2);
  ctl.abort(); ctl2.abort();
});

rtest('room: a long-polling phone or presenter keeps the room but never keeps practice bots awake', async () => {
  clock = T0;
  const st = makeStorage();
  const room = await boot(st, [], { BOT_IDLE_MS: '60000', IDLE_MS: '600000' });
  await room.init('ABCD', 'hash');
  await admin(room, { op: 'bots', on: true, groups: 3, seed: 2 });
  const active = room.meta.lastActive;
  for (let i = 1; i <= 6; i++) {                  // the page re-polls every 20 s for 2 minutes, nobody presses anything
    clock = T0 + i * 20000;
    await (await room.fetch(pollReq('pres1'))).json();
  }
  assert.equal(room.meta.lastActive, active, 'a poll is not human activity');
  assert.equal(room.botsAwake(clock), false);
  const seq = room.state.seq;
  await room.alarm();
  assert.equal(room.state.seq, seq, 'asleep: the bots did nothing');
  clock = T0 + 600000 + 1000;                     // past the idle limit, but the page is still polling
  await (await room.fetch(pollReq('pres1'))).json();
  await room.alarm();
  assert.ok(st.data.get('meta'), 'a page still polling keeps the room');
  clock += 600000 + 31000;                        // the page is gone too
  await room.alarm();
  assert.equal(st.data.size, 0, 'a quiet room is wiped');
});

rtest('room: an old silent socket next to a live one never makes a 25 ms alarm loop, and is closed', async () => {
  clock = T0;
  const st = makeStorage();
  const old = phone('pa', T0);
  const sockets = [old];
  const room = await boot(st, sockets);
  await room.init('ABCD', 'hash');
  clock = T0 + 1000;
  await say(room, old, { t: 'join', grp: 1 });
  await say(room, old, { t: 'claim', co: 'nike' });
  await admin(room, { op: 'phase', phase: 'deal' });
  const fresh = phone('pa', T0 + 30000);         // the phone roamed: a new socket, the old one went silent
  sockets.push(fresh);
  clock = T0 + 60000;
  fresh.pingAt = clock - 2000;
  await say(room, fresh, { t: 'claim', co: 'nike' });   // a no-op message from the new socket
  assert.equal(room.state.players.pa.connected, true);
  assert.ok(room.alarmAt - clock >= 1000, 'alarm in ' + (room.alarmAt - clock) + ' ms');
  let fired = 0;
  const end = clock + 10000;
  while (room.alarmAt !== null && room.alarmAt <= end && fired < 100) { clock = room.alarmAt; await room.alarm(); fired++; }
  assert.ok(fired <= 3, 'alarms in 10 s: ' + fired);
  assert.equal(old.readyState, 3, 'the stale socket was closed');
  assert.equal(fresh.readyState, 1, 'the live one stays');
  assert.equal(room.state.players.pa.connected, true);
});

rtest('room: a batch of silent sockets is tallied once; the one phone left voted No, so the vote fails', async () => {
  clock = T0;
  const st = makeStorage();
  const ph = ['a1', 'a2', 'y1', 'y2', 'n1'].map((d) => phone(d, T0));
  const room = await boot(st, ph);
  await room.init('ABCD', 'hash');
  clock = T0 + 1000;
  for (const ws of ph) await say(room, ws, { t: 'join', grp: 1 });
  await say(room, ph[0], { t: 'claim', co: 'nike' });
  await admin(room, { op: 'phase', phase: 'deal' });
  clock = T0 + 2000;
  await say(room, ph[2], { t: 'propose', to: 'skims', kind: 'contract' });
  await say(room, ph[3], { t: 'vote', yes: true });
  await say(room, ph[4], { t: 'vote', yes: false });
  assert.equal(room.state.ballots[0].status, 'open');
  clock = T0 + 1000 + 46000;                      // everyone but n1 went silent at the same moment (45 s stale)
  for (const ws of ph) ws.pingAt = null;
  ph[4].pingAt = clock - 1000;
  const b = room.state.ballots[0];
  b.expiresAt = clock + 10000;                    // keep the vote open across the silent stretch
  await room.alarm();
  assert.equal(room.state.players.a1.connected, false);
  assert.equal(room.state.players.n1.connected, true);
  assert.equal(room.state.ballots[0].status, 'failed');
  assert.equal(room.state.offers.length, 0);
});

// ---------- round 3 ----------

rtest('room r3: after a wake the long-poll phones keep their 30 s lease; an open vote is not decided by the socket phone alone', async () => {
  clock = T0;
  const st = makeStorage();
  const pa = phone('pa', T0);
  const sockets = [pa];
  let room = await boot(st, sockets);
  await room.init('ABCD', 'hash');
  clock = T0 + 1000;
  for (const d of ['pp1', 'pp2']) { room.polled.set(d, clock); room.pollers.set(d, clock); }
  for (const d of ['pa', 'pp1', 'pp2']) assert.equal((await room.apply({ t: 'join', grp: 1 }, d, false, clock)).ok, true);
  await say(room, pa, { t: 'claim', co: 'nike' });
  await admin(room, { op: 'phase', phase: 'deal' });
  clock = T0 + 5000;
  for (const d of ['pp1', 'pp2']) { room.polled.set(d, clock); room.pollers.set(d, clock); }
  await say(room, pa, { t: 'propose', to: 'skims', kind: 'contract' });
  assert.equal(room.state.ballots.filter((b) => b.status === 'open').length, 1);
  clock = T0 + 15000;                              // both poll leases still run (30 s from T0 + 5 s)
  pa.pingAt = clock - 1000;
  room = await boot(st, sockets);                  // evicted and rebuilt: the in-memory leases are gone
  assert.equal(room.state.players.pp1.connected, true);
  assert.equal(room.state.players.pp2.connected, true);
  assert.equal(room.state.ballots.filter((b) => b.status === 'open').length, 1, 'the vote is still open');
  assert.equal(room.state.deals.length, 0);
  // the poll phones are really gone: the lease from the wake runs out and the alarm drops them
  room.state.ballots.forEach((b) => { b.expiresAt = clock + 120000; });
  clock = T0 + 15000 + 31000;
  pa.pingAt = clock - 1000;
  await room.alarm();
  assert.equal(room.state.players.pp1.connected, false);
  assert.equal(room.state.players.pa.connected, true);
});

rtest('room: a cold restart keeps socket voters in an open ballot until they reconnect or the vote ends', async () => {
  clock = T0;
  const st = makeStorage();
  const pa = phone('pa', T0);
  const pb = phone('pb', T0);
  const sockets = [pa, pb];
  let room = await boot(st, sockets);
  await room.init('ABCD', 'hash');
  clock = T0 + 1000;
  await say(room, pa, { t: 'join', grp: 1 });
  await say(room, pb, { t: 'join', grp: 1 });
  const poll = (msg) => room.fetch(new Request('http://x/api/room/ABCD/msg', {
    method: 'POST', body: JSON.stringify({ dev: 'pp1', msg }),
  }));
  assert.equal((await room.fetch(new Request('http://x/api/room/ABCD/poll?dev=pp1'))).status, 200);
  assert.equal((await (await poll({ t: 'join', grp: 1 })).json()).ok, true);
  await say(room, pa, { t: 'claim', co: 'nike' });
  await admin(room, { op: 'phase', phase: 'deal' });
  clock += 1000;
  assert.equal((await (await poll({ t: 'propose', to: 'skims', kind: 'contract' })).json()).ok, true);
  const deadline = room.state.ballots[0].expiresAt;
  assert.equal(room.state.ballots[0].status, 'open');

  clock += 2000;
  const returning = [];
  room = await boot(st, returning);
  assert.equal(room.state.ballots[0].status, 'open');
  assert.equal(room.state.ballots[0].expiresAt, deadline);
  assert.equal(room.state.offers.length, 0);
  assert.equal(room.state.players.pb.connected, true);
  returning.push(phone('pa', clock));
  await say(room, returning[0], { t: 'vote', yes: false });
  assert.equal(room.state.ballots[0].status, 'open');
  clock = deadline;
  await room.alarm();
  assert.equal(room.state.ballots[0].status, 'failed');
  assert.equal(room.state.players.pb.connected, false);
  assert.equal(room.state.offers.length, 0);
});

rtest('room r3: a huge POST /msg body is refused without being read into memory', async () => {
  clock = T0;
  const st = makeStorage();
  const room = await boot(st, []);
  await room.init('ABCD', 'hash');
  // no declared length (a streamed upload): the read stops as soon as it passes the cap
  let pulled = 0;
  const body = new ReadableStream({
    pull(c) { pulled += 1; c.enqueue(new Uint8Array(64 * 1024)); if (pulled > 2000) c.close(); },
  });
  const big = new Request('http://x/api/room/ABCD/msg', { method: 'POST', body, duplex: 'half' });
  const r = await room.fetch(big);
  assert.equal(r.status, 413);
  assert.ok(pulled <= 3, 'chunks read: ' + pulled);   // stopped right after it passed 8 KB
  // a declared length over the cap is refused at once
  assert.equal(await readCapped({ headers: new Headers({ 'content-length': '90000000' }), body: null }, 8192), null);
  // a normal message still works
  const ok = await room.fetch(new Request('http://x/api/room/ABCD/msg', {
    method: 'POST', body: JSON.stringify({ dev: 'p1', msg: { t: 'leave' } }),
  }));
  assert.equal((await ok.json()).ok, true);
});

rtest('room r3: a late retry of an older step over POST does not pull the room back', async () => {
  clock = T0;
  const st = makeStorage();
  const room = await boot(st, []);
  await room.init('ABCD', 'hash');
  const step = (n, cn) => room.apply({ t: 'admin', op: 'step', step: n, id: 'pres-s' + n, cid: 'cpage', cn }, 'pres', true, clock);
  await step(5, 1);
  await step(7, 3);
  const late = await step(6, 2);
  assert.equal(late.ok, true);
  assert.equal(room.state.step, 7);
  assert.equal(JSON.parse(st.data.get('state')).step, 7);
});

// ---------- round 4 ----------

// A gone long-poll phone, and a silent socket, in a quiet room that is evicted before every alarm (production evicts
// a hibernatable room about 10 s after its last event). A wake must never renew a lease: the phone is disconnected
// about 30 s after its last poll (45 s after the last ping for a socket) and away 25 s later, and the 30 s alarm stops.
for (const mode of ['poll', 'silent socket']) {
  for (const step of [1, 4]) {
    rtest('room r4: a gone phone (' + mode + ', step ' + step + ') is dropped even when the room sleeps between alarms', async () => {
      clock = T0;
      const st = makeStorage();
      const steady = phone('steady', T0);
      const gone = phone('gone', T0);
      const sockets = mode === 'poll' ? [steady] : [steady, gone];
      let room = await boot(st, sockets);
      await room.init('ABCD', 'hash');
      clock = T0 + 1000;
      if (mode === 'poll') {
        // a real poll (no v: answered at once), so the lease is kept the way a phone's is
        const r = await room.fetch(new Request('http://x/api/room/ABCD/poll?dev=gone'));
        assert.equal((await r.json()).ok, true);
      }
      for (const d of ['steady', 'gone']) assert.equal((await room.apply({ t: 'join', grp: 1 }, d, false, clock)).ok, true);
      if (mode === 'poll') assert.ok(st.data.get('leases') && st.data.get('leases').gone, 'the lease is saved');
      await room.apply({ t: 'claim', co: 'nike' }, 'steady', false, clock);
      await admin(room, { op: 'step', step });
      const lastHeard = T0 + (mode === 'poll' ? 1000 : 0);   // the last poll, or the silent socket's opening
      const offBy = lastHeard + (mode === 'poll' ? 30000 : 45000) + 1500;
      let offAt = null;
      let awayAt = null;
      const alarms = [];
      for (let i = 0; i < 14; i++) {
        const at = st.alarm;
        assert.ok(at, 'an alarm is set');
        if (at > T0 + 600000) break;
        clock = at;
        alarms.push(at);
        steady.pingAt = clock - 2000;                // the steady phone keeps pinging (answered without waking)
        room = await boot(st, sockets);              // evicted while quiet, rebuilt by the alarm
        await room.alarm();
        const g = room.state.players.gone;
        if (offAt === null && (!g || g.connected === false)) offAt = clock;
        if (awayAt === null && (!g || g.away === true)) awayAt = clock;
      }
      if (mode === 'silent socket' && step === 4) {
        // outside joining and dealing the room never wakes just to look for silent sockets: it sleeps, and the next
        // event drops the silent one at once (a reveal has no votes to hold up)
        assert.equal(alarms.length, 0, 'no wake-ups: ' + alarms.map((t) => (t - T0) / 1000).join(' '));
        clock = T0 + 300000;
        room = await boot(st, sockets);
        assert.equal(room.state.players.gone.connected, false);
        return;
      }
      assert.ok(offAt !== null && offAt <= offBy, 'disconnected ' + (offAt === null ? 'never' : (offAt - lastHeard) / 1000 + ' s') + ' after it left');
      assert.ok(awayAt !== null && awayAt <= offAt + 25000 + 1500, 'away ' + (awayAt === null ? 'never' : (awayAt - offAt) / 1000 + ' s') + ' after it went off');
      // no alarm every 30 s for a lost lease once the phone is away
      const gaps = [];
      for (let i = 1; i < alarms.length; i++) if (alarms[i - 1] >= awayAt) gaps.push(alarms[i] - alarms[i - 1]);
      assert.ok(gaps.every((g) => Math.abs(g - 30250) > 1000), 'alarm gaps after away: ' + gaps.join(' '));
      if (step === 4) assert.ok(st.alarm > awayAt + 3600000, 'a quiet reveal sleeps until the idle check: ' + (st.alarm - awayAt));
    });
  }
}

rtest('room r4: a phone still polling keeps its real lease across a wake; a lease is saved only for players, at most every 10 s', async () => {
  clock = T0;
  const st = makeStorage();
  let room = await boot(st, []);
  await room.init('ABCD', 'hash');
  const poll = (d) => room.fetch(new Request('http://x/api/room/ABCD/poll?dev=' + d));
  clock = T0 + 1000;
  await poll('pp');
  await poll('stranger');                         // never joins: costs no storage
  assert.equal(st.data.get('leases'), undefined);
  assert.equal((await room.apply({ t: 'join', grp: 2 }, 'pp', false, clock)).ok, true);
  assert.deepEqual(st.data.get('leases'), { pp: T0 + 1000 });
  const puts = st.log.puts;
  clock = T0 + 5000;
  await poll('pp');                               // 4 s later: not written again
  assert.equal(st.log.puts, puts);
  clock = T0 + 12000;
  await poll('pp');                               // 11 s later: written
  assert.deepEqual(st.data.get('leases'), { pp: T0 + 12000 });
  clock = T0 + 30000;                             // 18 s after its last poll the room is evicted and woken
  room = await boot(st, []);
  assert.equal(room.state.players.pp.connected, true, 'still inside its real lease');
  clock = T0 + 43000;
  room = await boot(st, []);                      // 31 s after its last poll: a wake grants nothing new
  assert.equal(room.state.players.pp.connected, false);
});

rtest('room r4: socket slots: the presenter always gets in, a full room closes a socket that never joined, 3 per device', async () => {
  clock = T0;
  const st = makeStorage();
  const sockets = [];
  const room = await boot(st, sockets);
  await room.init('ABCD', 'hash');
  // a real phone joins, then one script opens 399 sockets with made-up ids from one IP
  const real = phone('real1', T0);
  sockets.push(real);
  assert.equal((await room.apply({ t: 'join', grp: 1 }, 'real1', false, clock)).ok, true);
  for (let i = 0; i < 399; i++) sockets.push(new FakeWS({ dev: 'junk' + i, admin: false, ip: 'flood', at: T0 + i }));
  const add = (dev, admin, ip = 'school') => {
    const ok = room.makeRoomFor(dev, admin, clock);
    if (ok) sockets.push(new FakeWS({ dev, admin, ip, at: clock }));
    return ok;
  };
  const open = () => sockets.filter((w) => w.readyState === 1);
  clock = T0 + 5000;
  // the flood is younger than 15 s: a phone is refused for now (it polls), the presenter still gets a reserved slot
  assert.equal(add('late1', false), false);
  assert.equal(add('pres', true), true);
  assert.equal(open().length, 401);
  clock = T0 + 20000;
  // now the oldest flood socket gives way; the joined phone and the presenter are never closed
  assert.equal(add('late1', false), true);
  assert.equal(sockets[1].readyState, 3, 'the oldest junk socket was closed');
  assert.equal(real.readyState, 1);
  assert.equal(sockets.find((w) => w.att.dev === 'pres').readyState, 1);
  // a fourth socket of one device closes its oldest
  for (let i = 0; i < 3; i++) { clock += 1; assert.equal(add('tabs', false), true); }
  clock += 1;
  assert.equal(add('tabs', false), true);
  const tabs = sockets.filter((w) => w.att.dev === 'tabs');
  assert.deepEqual(tabs.map((w) => w.readyState), [3, 1, 1, 1]);
  // a room full of real players refuses one more phone, but the presenter can still reconnect
  for (const w of open()) if (!w.att.admin && !room.state.players[w.att.dev]) room.state.players[w.att.dev] = { ...room.state.players.real1 };
  assert.equal(add('late2', false), false);
  assert.equal(add('pres2', true), true);
});

rtest('room r4: the presenter key works from the x-df-key header; a device holds at most 3 long-polls', async () => {
  clock = T0;
  const { sha256Hex } = await import('../worker/util.js');
  const st = makeStorage();
  const room = await boot(st, []);
  await room.init('ABCD', await sha256Hex('k3y'));
  const get = (q, headers) => room.fetch(new Request('http://x/api/room/ABCD/poll?' + q, { headers }));
  const pv = await (await get('dev=pres', { 'x-df-key': 'k3y' })).json();
  assert.equal(pv.ok, true);
  assert.ok(pv.view && 'counts' in pv.view && !('me' in pv.view), 'a presenter view');
  assert.equal((await get('dev=pres', { 'x-df-key': 'nope' })).status, 403);
  assert.equal((await (await get('dev=pres&key=k3y')).json()).ok, true, 'old pages and tools still work');
  // three held polls for one device are allowed; a fourth is told to slow down at once
  for (let i = 0; i < 3; i++) room.waiters.add({ dev: 'ph', admin: false, v: 0, key: '', resolve() {} });
  const r = await get('dev=ph&v=' + room.state.seq);
  assert.equal(r.status, 429);
  room.waiters.clear();
});

rtest('room r4: admin kick removes the named target, never the presenter device that sent it', async () => {
  clock = T0;
  const st = makeStorage();
  const room = await boot(st, []);
  await room.init('ABCD', 'hash');
  assert.equal((await room.apply({ t: 'join', grp: 3 }, 'kid', false, clock)).ok, true);
  const r = await room.apply({ t: 'admin', op: 'kick', target: 'kid', dev: 'kid' }, 'pres-dev', true, clock);
  assert.equal(r.ok, true);
  assert.equal(room.state.players.kid, undefined);
  const again = await room.apply({ t: 'admin', op: 'kick', target: 'kid' }, 'pres-dev', true, clock);
  assert.equal(again.ok, false);
  assert.equal(again.reason, 'That phone is not in the game.');
});

rtest('room r5: a projector long-polling alone after class never keeps the alarm firing; a polling player still drops on time', async () => {
  clock = T0;
  const { sha256Hex } = await import('../worker/util.js');
  const st = makeStorage();
  const room = await boot(st, []);
  await room.init('ABCD', await sha256Hex('k3y'));
  const presPoll = () => room.fetch(new Request('http://x/api/room/ABCD/poll?dev=pres', { headers: { 'x-df-key': 'k3y' } }));
  clock = T0 + 1000;
  await (await room.fetch(pollReq('kid'))).json();      // one phone on the long-poll fallback joins, then leaves
  assert.equal((await room.apply({ t: 'join', grp: 1 }, 'kid', false, clock)).ok, true);
  await admin(room, { op: 'step', step: 8 });             // the wrap: nothing left to do
  await (await presPoll()).json();
  const fired = [];
  let offAt = null;
  const end = T0 + 600000;
  for (let t = clock + 1000; t <= end; t += 1000) {
    while (room.alarmAt !== null && room.alarmAt <= t) {
      clock = room.alarmAt;
      fired.push(clock);
      await room.alarm();
      if (offAt === null && room.state.players.kid.connected === false) offAt = clock;
    }
    clock = t;
    if ((t - T0) % 20000 === 0) await (await presPoll()).json();   // the projector re-polls every 20 s
  }
  assert.ok(offAt !== null && offAt <= T0 + 1000 + 30000 + 1500, 'the phone was marked off ' + (offAt === null ? 'never' : (offAt - T0) / 1000 + ' s'));
  // before the fix: one wake every 20 s (about 30 in 10 minutes), each with nothing to do
  assert.ok(fired.length <= 3, 'alarms in 10 minutes: ' + fired.map((x) => (x - T0) / 1000).join(' '));
  assert.ok(st.data.get('meta'), 'the open projector still keeps the room');
});

// Round 6: one script holding thousands of long-polls under made-up ids froze a live room (every change made a
// view for every held poll). Past 100 held guest polls a guest is parked: no view on a change, woken by its own join.
rtest('room r6: guest long-polls past the cap are parked; a change makes no view for them; a parked phone that joins gets its view', async () => {
  clock = T0;
  const st = makeStorage();
  const ws = phone('p1');
  const room = await boot(st, [ws]);
  await room.init('ABCD', 'hash');
  await say(room, ws, { t: 'join', grp: 1 });
  flush(room);
  const ctls = [];
  const hold = async (dev) => {
    const first = await (await room.fetch(pollReq(dev))).json();
    const ctl = new AbortController();
    ctls.push(ctl);
    const p = room.fetch(pollReq(dev, first.v, ctl.signal));
    await new Promise((r) => setImmediate(r));
    return { p };   // wrapped: an async function returning the promise itself would wait out the hold
  };
  try {
    for (let i = 0; i < 100; i++) await hold('g' + i);
    assert.equal(room.waiters.size, 100, '100 guest polls are held');
    assert.equal(room.parked.size, 0);
    const late = (await hold('late1')).p;
    await hold('late2');
    assert.equal(room.waiters.size, 100, 'no more guests are held');
    assert.equal(room.parked.size, 2, 'the next guests are parked');
    // a seated phone on long-poll still holds past the cap
    await room.apply({ t: 'join', grp: 2 }, 'pl2', false, clock);
    flush(room);
    await hold('pl2');
    assert.ok([...room.waiters].some((w) => w.dev === 'pl2'), 'a player always holds');
    // a change: a parked guest that did not join stays parked (no view work for it)
    await say(room, ws, { t: 'claim', co: 'nike' });
    flush(room);
    await new Promise((r) => setImmediate(r));
    assert.equal(room.parked.size, 2);
    // the parked phone joins: its poll ends at once with its own seated view
    await room.apply({ t: 'join', grp: 3 }, 'late1', false, clock);
    flush(room);
    const got = await (await late).json();
    assert.ok(got.ok && got.view, 'the parked poll returns a view');
    assert.equal(room.parked.size, 1);
  } finally {
    for (const c of ctls) c.abort();
  }
});

rtest('only the presenter can exit during an active cold-open poll', async () => {
  const room = await boot(makeStorage(), []);
  await room.init('ABCD', 'hash', 'beverage');
  const guest = msg => room.apply(msg, 'phone1', false, clock);
  assert.equal((await guest({t:'coldOpenVote', round:1, choice:'buy'})).ok, true);
  assert.equal((await guest({t:'admin', op:'end'})).ok, false);
  assert.equal((await admin(room, {op:'end'})).ok, true);
  assert.equal(JSON.parse(room.guestView('phone1').j).screen, 'ended');
  assert.equal(JSON.parse(room.guestView('latephone').j).screen, 'ended');
});

rtest('cold open personalizes guest votes across revive and releases the original room', async () => {
  const storage = makeStorage();
  let room = await boot(storage, []);
  await room.init('ABCD', 'hash', 'food-truck');
  const vote = { t: 'coldOpenVote', round: 1, choice: 'buy', cid: 'page', cn: 3 };
  const send = msg => room.apply(msg, 'phone1', false, clock);
  const stage = value => admin(room, { op: 'coldOpenStage', stage: value });
  assert.equal((await send({ t: 'join', grp: 1 })).ok, false);
  assert.equal((await send({ t: 'admin', op: 'coldOpenStage', stage: 'join' })).ok, false);
  assert.equal((await stage('results2')).ok, false);
  assert.equal((await send(vote)).ok, true);
  await send({ ...vote, cn: 2, choice: 'team' });
  room = await boot(storage, []);
  assert.deepEqual(JSON.parse(room.guestView('phone1').j).coldOpen,
    { stage: 'vote1', scenario: 'food-truck', choice: 'buy' });
  const other = await (await room.fetch(pollReq('phone2'))).json();
  assert.equal(other.view.screen, 'coldOpen');
  assert.equal(other.view.coldOpen.choice, null);
  const mine = await (await room.fetch(pollReq('phone1'))).json();
  assert.equal(mine.view.coldOpen.choice, 'buy');
  const presenter = new FakeWS({ dev: 'presenter', admin: true });
  room.sendView(presenter, presenter.att, true);
  assert.deepEqual(JSON.parse(presenter.out[0]).view.coldOpen, {
    scenario: 'food-truck', stage: 'vote1', voteEndsAt: clock + 120000,
    counts: [{ buy: 1, merge: 0, team: 0 }, { buy: 0, merge: 0, team: 0 }],
  });
  for (const next of ['results1', 'evidence', 'vote2', 'results2', 'comparison', 'hold']) {
    assert.equal((await stage(next)).ok, true);
    assert.equal((await stage(next)).ok, true);
    assert.equal((await send({ ...vote, cn: 4 })).ok, false);
  }
  assert.equal((await stage('join')).ok, true);
  assert.equal((await stage('vote1')).ok, false);
  assert.equal(room.state.step, 0);
  assert.equal((await send({ t: 'join', grp: 1 })).ok, true);
});

rtest('cold vote deadlines survive recovery and close without the presenter', async () => {
  clock = T0;
  const storage = makeStorage();
  let room = await boot(storage, []);
  await room.init('ABCD', 'hash', 'food-truck');
  assert.equal(storage.alarm, clock + 120000);
  const vote = round => room.apply({ t: 'coldOpenVote', round, choice: 'buy' }, 'phone1', false, clock);
  assert.equal((await vote(1)).ok, true);
  const legacy = JSON.parse(await storage.get('state'));
  delete legacy.coldOpen.voteEndsAt;
  await storage.put('state', JSON.stringify(legacy));
  clock += 1000;
  room = await boot(storage, []);
  const deadline = clock + 120000;
  assert.equal(storage.alarm, deadline);
  clock = deadline - 1;
  room = await boot(storage, []);
  assert.equal(room.state.coldOpen.voteEndsAt, deadline);
  clock++;
  assert.equal((await vote(1)).ok, false);
  assert.equal(room.state.coldOpen.stage, 'results1');
  await admin(room, { op: 'coldOpenStage', stage: 'evidence' });
  await admin(room, { op: 'coldOpenStage', stage: 'vote2' });
  assert.equal(storage.alarm, clock + 90000);
  assert.equal((await vote(2)).ok, true);
  clock += 90000;
  await room.alarm();
  room = await boot(storage, []);
  assert.equal(room.state.coldOpen.stage, 'results2');
  assert.equal((await vote(2)).ok, false);
  assert.deepEqual(room.state.coldOpen.votes.phone1, { 1: 'buy', 2: 'buy' });
});

rtest('host adjusts only the active cold vote deadline and results lock both rounds', async () => {
  clock = T0;
  const storage = makeStorage();
  let room = await boot(storage, []);
  await room.init('ABCD', 'hash', 'food-truck');
  const adjust = (round, seconds, extra = {}) => admin(room, { op: 'coldVoteTime', round, seconds, ...extra });
  const vote = round => room.apply({ t: 'coldOpenVote', round, choice: 'buy' }, 'phone1', false, clock);
  assert.equal((await room.apply({ t: 'admin', op: 'coldVoteTime', round: 1, seconds: 30 }, 'phone1', false, clock)).ok, false);
  for (const args of [[2, 30], ['1', 30], [1, '30'], [1, 0]]) assert.equal((await adjust(...args)).ok, false);
  assert.equal((await vote(1)).ok, true);
  clock += 5000;
  assert.equal((await adjust(1, 30, { id: 'extend' })).ok, true);
  room = await boot(storage, []);
  await adjust(1, 30, { id: 'extend' });
  assert.equal(storage.alarm, T0 + 150000);
  assert.equal((await adjust(1, -30)).ok, true);
  assert.equal(storage.alarm, T0 + 120000);
  clock = storage.alarm - 30000;
  assert.equal((await adjust(1, -30)).ok, true);
  assert.equal(room.state.coldOpen.stage, 'results1');
  assert.equal((await vote(1)).ok, false);
  for (const stage of ['evidence', 'vote2']) await admin(room, { op: 'coldOpenStage', stage });
  await adjust(1, 30, { id: 'extend' });
  assert.equal((await adjust(1, -30)).ok, false);
  assert.equal(storage.alarm, clock + 90000);
  assert.equal((await vote(2)).ok, true);
  assert.equal((await adjust(2, -30)).ok, true);
  assert.equal(storage.alarm, clock + 60000);
  clock = storage.alarm;
  assert.equal((await adjust(2, 30)).ok, false);
  clock++;
  assert.equal((await adjust(2, -30)).ok, false);
  assert.equal(room.state.coldOpen.stage, 'results2');
  assert.equal((await vote(2)).ok, false);
  assert.deepEqual(room.state.coldOpen.votes.phone1, { 1: 'buy', 2: 'buy' });
});
