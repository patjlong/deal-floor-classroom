// Round 3 fixes: message order (a late retry never undoes a newer choice), the rehearsal drill count, the Due
// Diligence credit on the reveal, the Cultural clash partner rule, and the client's silent-socket fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import {
  createGame, handle, reduce, setPhase, scoreDeal, roleIntel, drillTally, presenterView, viewFor, KNOWN_DILIGENCE_LABEL,
} from '../shared/engine.js';
import { connect } from '../shared/client.js';

const T = 1000000;
let n = 0;
const m = (msg) => ({ id: 'r3-' + ++n, ...msg });
const go = (s, msg, now = T) => handle(s, m(msg), now);
const PICKS = { acquire: { pro: 0, con: 1 }, merge: { pro: 2, con: 3 }, ally: { pro: 1, con: 0 } };

// ---------- message order ----------

test('r3 order: a late "step 6" retry after "step 7" is refused as stale and changes nothing', () => {
  let s = createGame(DATA);
  const adm = (step, cn, cid = 'cpres1') => go(s, { t: 'admin', op: 'step', step, dev: 'pres', cid, cn });
  s = adm(5, 1).state;
  // step 6 (cn 2) is lost on the way; step 7 (cn 3) lands
  s = adm(7, 3).state;
  assert.equal(s.step, 7);
  assert.equal(s.phase, 'drill');
  const late = adm(6, 2);
  assert.equal(late.ok, true);                 // nothing for the page to retry or toast
  assert.equal(late.code, 'stale');
  assert.equal(late.state, s);                 // untouched
  assert.equal(late.state.step, 7);
  // a second projector tab (its own page id) is not blocked by the first tab's counter
  const other = adm(6, 1, 'cpres2');
  assert.equal(other.code, null);
  assert.equal(other.state.step, 6);
  // messages without a stamp (tools, bots, old pages) work exactly as before
  assert.equal(go(s, { t: 'admin', op: 'step', step: 4, dev: 'pres' }).state.step, 4);
});

test('r3 order: a late join to group 3 never moves a phone that tapped group 4 after it', () => {
  let s = createGame(DATA);
  s = go(s, { t: 'join', grp: 2, dev: 'ph', cid: 'cphone', cn: 1 }).state;
  // tap 3 is lost, tap 4 lands
  s = go(s, { t: 'join', grp: 4, dev: 'ph', cid: 'cphone', cn: 3 }).state;
  assert.equal(s.players.ph.grp, 4);
  const late = go(s, { t: 'join', grp: 3, dev: 'ph', cid: 'cphone', cn: 2 });
  assert.equal(late.code, 'stale');
  assert.equal(late.state.players.ph.grp, 4);
  // in group 4, tap 3 (lost), tap 4 again (nothing to change): the late 3 still loses
  const noop = go(s, { t: 'join', grp: 4, dev: 'ph', cid: 'cphone', cn: 5 });
  assert.equal(noop.ok, true);
  assert.equal(noop.state.seq, s.seq);         // nothing on screen changed
  assert.equal(go(noop.state, { t: 'join', grp: 3, dev: 'ph', cid: 'cphone', cn: 4 }).code, 'stale');
  // a newer tap still works
  assert.equal(go(noop.state, { t: 'join', grp: 3, dev: 'ph', cid: 'cphone', cn: 6 }).state.players.ph.grp, 3);
  // another phone's counter is its own
  assert.equal(go(s, { t: 'join', grp: 3, dev: 'ph2', cid: 'cphone', cn: 1 }).state.players.ph2.grp, 3);
});

test('r3 order: a late practice toggle is refused; additive admin ops (reveal, +30 s) are never refused', () => {
  let s = createGame(DATA);
  // D pressed: the first toggle is lost, the second lands (bots on). The late first toggle must not switch them off.
  s = go(s, { t: 'admin', op: 'bots', groups: 5, dev: 'pres', cid: 'cp', cn: 2 }).state;
  assert.equal(s.bots.on, true);
  const late = go(s, { t: 'admin', op: 'bots', groups: 5, dev: 'pres', cid: 'cp', cn: 1 });
  assert.equal(late.code, 'stale');
  assert.equal(late.state.bots.on, true);
  // deal window: +30 s sent twice, the first arriving late, both count
  let d = setPhase(createGame(DATA), 'deal', T);
  const end = d.dealEndsAt;
  d = go(d, { t: 'admin', op: 'addTime', seconds: 30, dev: 'pres', cid: 'cp', cn: 5 }).state;
  d = go(d, { t: 'admin', op: 'addTime', seconds: 30, dev: 'pres', cid: 'cp', cn: 4 }).state;
  assert.equal(d.dealEndsAt, end + 60000);
});

test('r3 order: a late vote on the same ballot is refused, a vote on another ballot is not; drill answers keep the newest', () => {
  let s = createGame(DATA);
  for (const dv of ['a', 'b', 'c']) s = go(s, { t: 'join', grp: 1, dev: dv }).state;
  s = go(s, { t: 'claim', co: 'nike', dev: 'a' }).state;
  s = setPhase(s, 'deal', T);
  s = go(s, { t: 'propose', to: 'skims', kind: 'contract', dev: 'a' }).state;
  const b = s.ballots.find((x) => x.status === 'open');
  assert.ok(b);
  s = go(s, { t: 'vote', ballot: b.id, yes: false, dev: 'b', cid: 'cb', cn: 9 }).state;
  const late = go(s, { t: 'vote', ballot: b.id, yes: true, dev: 'b', cid: 'cb', cn: 8 });
  assert.equal(late.code, 'stale');
  assert.equal(late.state.ballots.find((x) => x.id === b.id).votes.b, false);
  // drill: the newer answer stays
  let d = go(setPhase(createGame(DATA), 'drill', T), { t: 'admin', op: 'drillOpen' }).state;
  d = go(d, { t: 'drill', dev: 'p', picks: PICKS, final: 'ally', cid: 'cp', cn: 3 }).state;
  d = go(d, { t: 'drill', dev: 'p', picks: PICKS, final: 'merge', cid: 'cp', cn: 2 }).state;
  assert.equal(d.drills.p.final, 'ally');
});

test('r3 order: bad stamps are ignored, the memory stays small and survives a JSON round trip', () => {
  let s = createGame(DATA);
  for (const cid of ['__proto__', 'constructor', 'x'.repeat(40), 5]) {
    const r = go(s, { t: 'admin', op: 'step', step: 1, dev: 'pres', cid, cn: 1 });
    assert.equal(r.ok, true);
    assert.equal(r.state.order, undefined);
  }
  // 600 phones (a 'leave' with nothing to leave is a no-op, still remembered), then one phone with 10 page ids
  for (let i = 0; i < 600; i++) s = go(s, { t: 'leave', dev: 'p' + i, cid: 'c1', cn: i }).state;
  for (let i = 0; i < 10; i++) s = go(s, { t: 'leave', dev: 'q', cid: 'c' + i, cn: 1 }).state;
  assert.equal(Object.keys(s.order).length, 400);
  for (const v of Object.values(s.order)) assert.ok(Object.keys(v).length <= 4);
  s = go(s, { t: 'join', grp: 5, dev: 'zz', cid: 'cz', cn: 10 }).state;
  const back = JSON.parse(JSON.stringify(s));
  assert.equal(go(back, { t: 'join', grp: 6, dev: 'zz', cid: 'cz', cn: 9 }).code, 'stale');
  // reset forgets everything
  assert.equal(reduce(s, { t: 'admin', op: 'reset' }, T).order, undefined);
});

// ---------- rehearsal drill count ----------

test('r3 drill: with bots and one real phone (a rehearsal) the bots still count; two real phones drop them', () => {
  let s = go(setPhase(createGame(DATA), 'drill', T), { t: 'admin', op: 'drillOpen' }).state;
  s = go(s, { t: 'join', grp: 1, dev: 'pat' }).state;   // join is closed in the drill: pat is not a player
  for (let i = 1; i <= 5; i++) s = go(s, { t: 'drill', dev: 'bot-' + i + '-1', picks: PICKS, final: 'merge' }).state;
  s = go(s, { t: 'drill', dev: 'pat', picks: PICKS, final: 'ally' }).state;
  assert.equal(drillTally(s).count, 6);
  assert.equal(presenterView(s, T).drill.sent, 6);
  s = go(s, { t: 'drill', dev: 'student', picks: PICKS, final: 'acquire' }).state;
  assert.equal(drillTally(s).count, 2);
  assert.deepEqual(drillTally(s).finals, { acquire: 1, merge: 0, ally: 1 });
});

test('r3 drill: a rehearsal phone that is a player counts as the one real phone too', () => {
  let s = createGame(DATA);
  s = go(s, { t: 'join', grp: 1, dev: 'pat' }).state;
  s = go(setPhase(s, 'drill', T), { t: 'admin', op: 'drillOpen' }).state;
  for (let i = 1; i <= 3; i++) s = go(s, { t: 'drill', dev: 'bot-' + i + '-1', picks: PICKS, final: 'merge' }).state;
  s = go(s, { t: 'drill', dev: 'pat', picks: PICKS, final: 'ally' }).state;
  assert.equal(drillTally(s).count, 4);
});

// ---------- Due Diligence credit ----------

test('r3 diligence: a team that checked Poppi and then took a stake sees "Due Diligence found it", same penalty', () => {
  const plain = scoreDeal(DATA, { a: 'nike', b: 'poppi', kind: 'stake' });
  assert.deepEqual(plain.risks.map((r) => r.label), ['Poor due diligence']);
  const known = scoreDeal(DATA, { a: 'nike', b: 'poppi', kind: 'stake', known: ['poppi'] });
  assert.equal(known.risks[0].label, KNOWN_DILIGENCE_LABEL);
  assert.equal(known.risks[0].known, true);
  assert.equal(known.risks[0].term, 'diligence');
  assert.equal(known.value, plain.value);       // the score does not move (sim balance unchanged)
  assert.equal(known.risks[0].penalty, plain.risks[0].penalty);
});

test('r3 diligence: makeDeal records what the dealing team checked; reveal and the phone result show it', () => {
  let s = createGame(DATA);
  s = go(s, { t: 'join', grp: 1, dev: 'ceo1' }).state;
  s = go(s, { t: 'join', grp: 1, dev: 'cfo1' }).state;
  s = go(s, { t: 'join', grp: 1, dev: 'dd1' }).state;
  s = go(s, { t: 'claim', co: 'nike', dev: 'ceo1' }).state;
  s = setPhase(s, 'deal', T);
  const roles = viewFor(s, 'dd1').me.roles;
  const dd = ['ceo1', 'cfo1', 'dd1'].find((d) => viewFor(s, d).me.roles.includes('dd'));
  assert.ok(dd, 'someone holds Due Diligence: ' + roles);
  s = go(s, { t: 'investigate', co: 'poppi', dev: dd }).state;
  s = go(s, { t: 'admin', op: 'deal', from: 'nike', to: 'poppi', kind: 'stake' }).state;
  assert.deepEqual(s.deals[0].known, ['poppi']);
  s = setPhase(s, 'reveal', T + 1000);
  s = go(s, { t: 'admin', op: 'reveal', deal: s.deals[0].id }, T + 2000).state;
  const pv = presenterView(s, T + 2000).deals[0].score.risks;
  assert.equal(pv[0].label, KNOWN_DILIGENCE_LABEL);
  const r = viewFor(s, 'ceo1').result;
  assert.equal(r.risks[0].label, KNOWN_DILIGENCE_LABEL);
  assert.equal(r.risks[0].known, true);
  // a team that did not check keeps the plain term
  let t = createGame(DATA);
  t = go(t, { t: 'admin', op: 'deal', from: 'nike', to: 'poppi', kind: 'stake' }).state;
  assert.equal(t.deals[0].known, undefined);
  assert.equal(presenterView(t, T).deals[0].score.risks[0].label, 'Poor due diligence');
});

// ---------- Cultural clash needs a corporate partner ----------

test('r3 culture: the culture cards hit only with a large or giant partner bigger than the card owner', () => {
  const risks = (a, b, kind) => scoreDeal(DATA, { a, b, kind }).risks.map((r) => r.co + ':' + r.term).sort();
  assert.deepEqual(risks('skims', 'olipop', 'jv'), []);                       // mid + startup: no giant, no clash
  assert.deepEqual(risks('olipop', 'skims', 'jv'), []);
  assert.deepEqual(risks('poppi', 'skims', 'merge'), ['poppi:diligence']);    // Skims "vs a corporate giant": Poppi is not one
  assert.deepEqual(risks('coca-cola', 'olipop', 'buy'), ['coca-cola:overpay', 'olipop:culture']);
  assert.deepEqual(risks('nike', 'skims', 'jv'), ['skims:culture']);
  assert.deepEqual(risks('waymo', 'skims', 'jv'), ['skims:culture']);         // large counts as corporate
  // every culture hit over all allowed pairs has a large or giant partner
  const byId = Object.fromEntries(DATA.COMPANIES.map((c) => [c.id, c]));
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) {
    if (a === b) continue;
    for (const kind of ['buy', 'merge', 'jv', 'stake', 'contract']) {
      for (const r of scoreDeal(DATA, { a: a.id, b: b.id, kind }).risks) {
        if (r.term !== 'culture') continue;
        const partner = r.co === a.id ? b : a;
        assert.ok(['large', 'giant'].includes(byId[partner.id].tier), r.co + ' culture with ' + partner.id);
      }
    }
  }
});

test('r3 culture: the Due Diligence card on the phone says it cannot hit a deal with your company', () => {
  const fromPoppi = roleIntel(DATA, 'poppi', 'dd', { investigated: ['olipop', 'skims'] }).picks;
  assert.equal(fromPoppi[0].triggers, null);      // Olipop's culture card: Poppi is no corporate parent
  assert.equal(fromPoppi[1].triggers, null);      // Skims's culture card: Poppi is no corporate giant
  const fromPepsi = roleIntel(DATA, 'pepsico', 'dd', { investigated: ['olipop', 'poppi'] }).picks;
  assert.deepEqual(fromPepsi[0].triggers.map((t) => t.kind), ['buy', 'merge', 'jv']);
  assert.ok(fromPepsi[1].triggers.length > 0);    // other risks keep their triggers
});

// ---------- client: silent sockets and order stamps ----------

const hang = (init) => new Promise((resolve, reject) => {
  if (init && init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted')));
});

test('r3 client: a socket that opens but never sends a view falls back to polling and the phone gets views', async () => {
  let opens = 0;
  let polls = 0;
  const views = [];
  class SilentWS {
    constructor() { opens += 1; setTimeout(() => { if (this.onopen) this.onopen(); }, 5); }
    send() {}
    close() { setTimeout(() => { if (this.onclose) this.onclose({ code: 1006 }); }, 1); }
  }
  const fetch = async (url, init = {}) => {
    if (url.includes('/poll')) {
      polls += 1;
      if (polls === 1) return { status: 200, json: async () => ({ ok: true, v: 1, view: { v: 2, gen: 1, seq: 1 } }) };
      return hang(init);
    }
    return { status: 200, json: async () => ({ ok: true, reason: '' }) };
  };
  const conn = connect({
    room: 'ABCD', dev: 'silent1', base: 'http://x', WebSocket: SilentWS, fetch, firstViewMs: 80, stableMs: 40,
    onState: (v) => views.push(v),
  });
  const t0 = performance.now();
  while (!views.length && performance.now() - t0 < 6000) await new Promise((r) => setTimeout(r, 20));
  const mode = conn.mode;
  const status = conn.status;
  // a send while no socket has proven itself goes by POST at once (no 6 s wait for a socket ack)
  const s0 = performance.now();
  const r = await conn.send({ t: 'claim', co: 'nike' });
  const sendMs = performance.now() - s0;
  conn.close();
  assert.equal(views.length, 1, 'got a view by polling');
  assert.equal(mode, 'poll');
  assert.equal(status, 'up');
  assert.ok(opens >= 2 && opens <= 3, 'socket attempts before the fallback: ' + opens);
  assert.equal(r.ok, true);
  assert.ok(sendMs < 1000, 'send took ' + Math.round(sendMs) + ' ms');
});

test('r3 client: a socket counts only after its first view; then it is used and the status is up', async () => {
  const statuses = [];
  const views = [];
  class GoodWS {
    constructor() {
      setTimeout(() => {
        if (this.onopen) this.onopen();
        setTimeout(() => { if (this.onmessage) this.onmessage({ data: JSON.stringify({ t: 'view', view: { v: 2, gen: 1, seq: 3 } }) }); }, 30);
      }, 5);
    }
    send() {}
    close() {}
  }
  const conn = connect({
    room: 'ABCD', dev: 'good1', base: 'http://x', WebSocket: GoodWS, fetch: async (u, init) => hang(init), firstViewMs: 500,
    onStatus: (s) => statuses.push(s), onState: (v) => views.push(v),
  });
  await new Promise((r) => setTimeout(r, 15));
  const before = conn.status;                    // open, no view yet: still connecting
  await new Promise((r) => setTimeout(r, 80));
  const mode = conn.mode;
  conn.close();
  assert.equal(before, 'connecting');
  assert.equal(mode, 'ws');
  assert.deepEqual(statuses, ['connecting', 'up']);
  assert.equal(views.length, 1);
});

test('r3 client: every message carries the page id and a rising counter, kept on each retry', async () => {
  const bodies = [];
  let first = true;
  const fetch = async (url, init = {}) => {
    if (url.includes('/msg')) {
      bodies.push(JSON.parse(init.body));
      if (first) { first = false; return new Promise(() => {}); }   // the first try stalls: retried, same stamp
      return { status: 200, json: async () => ({ ok: true, reason: '' }) };
    }
    return hang(init);
  };
  const conn = connect({ room: 'ABCD', dev: 'stamp1', base: 'http://x', WebSocket: null, fetch, postTimeoutMs: 100 });
  await conn.admin({ op: 'step', step: 6 });
  await conn.admin({ op: 'step', step: 7 });
  conn.close();
  assert.equal(bodies.length, 3);
  const [a, a2, b] = bodies.map((x) => x.msg);
  assert.equal(a.id, a2.id);
  assert.equal(a.cn, a2.cn);
  assert.equal(a.cid, b.cid);
  assert.match(a.cid, /^[\w-]{1,16}$/);
  assert.ok(b.cn > a.cn);
  // and the engine takes them in that order: the late step 6 loses
  let s = createGame(DATA);
  s = handle(s, { ...b, t: 'admin', dev: 'pres' }, T).state;
  const late = handle(s, { ...a, t: 'admin', dev: 'pres' }, T);
  assert.equal(late.code, 'stale');
  assert.equal(late.state.step, 7);
});
