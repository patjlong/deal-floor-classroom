// Random message soup: the engine must never throw and must keep its invariants.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import { CONFIG, KIND_IDS, createGame, handle, tick, setConnected, nextAlarm, viewFor, presenterView, makeRng, canMerge } from '../shared/engine.js';

const COS = DATA.COMPANIES.map((c) => c.id);
const SKIP = Symbol('skip');

function check(s) {
  const used = new Set();
  for (const d of s.deals) {
    assert.ok(!used.has(d.a) && !used.has(d.b), 'company in two deals');
    used.add(d.a); used.add(d.b);
    assert.notEqual(d.a, d.b);
    if (d.kind === 'merge') assert.ok(canMerge(DATA.COMPANIES.find((c) => c.id === d.a), DATA.COMPANIES.find((c) => c.id === d.b)));
  }
  const claimed = new Set();
  for (const g of Object.keys(s.teams)) {
    const t = s.teams[g];
    assert.equal(t.grp, Number(g));
    if (t.co) { assert.ok(!claimed.has(t.co), 'company claimed twice'); claimed.add(t.co); }
    for (const dv of t.members) assert.equal(s.players[dv].grp, t.grp);
    assert.ok(t.members.length <= CONFIG.maxTeam);
  }
  for (const dv of Object.keys(s.players)) assert.ok(s.teams[s.players[dv].grp].members.includes(dv));
  for (const b of s.ballots) if (b.status === 'open') {
    assert.ok(s.teams[b.grp], 'ballot for a team that exists');
    assert.equal(s.phase, 'deal');
  }
  assert.equal(s.ballots.filter((b) => b.status === 'open' && b.type === 'propose').map((b) => b.grp).length,
    new Set(s.ballots.filter((b) => b.status === 'open' && b.type === 'propose').map((b) => b.grp)).size, 'one proposal per team');
  const pend = s.offers.filter((o) => o.status === 'pending');
  assert.equal(new Set(pend.map((o) => o.from)).size, pend.length, 'one pending offer per company');
  for (const o of pend) assert.ok(!used.has(o.from) && !used.has(o.to));
  assert.ok(s.events.length <= CONFIG.maxEvents);
  assert.ok(s.seen.length <= CONFIG.seenMax);
}

test('fuzz: 6 seeds of random traffic keep every invariant and never throw', () => {
  const stats = { deals: 0, passed: 0 };
  for (let seed = 1; seed <= 6; seed++) {
    const rng = makeRng(seed * 101);
    const pick = (a) => a[Math.floor(rng() * a.length)];
    const devs = Array.from({ length: 40 }, (_, i) => 'f' + i);
    let s = createGame(DATA);
    let now = 5000000;
    let lastSeq = 0;
    for (let i = 0; i < 2500; i++) {
      now += Math.floor(rng() * 4000);
      const dev = pick(devs);
      const r = rng();
      let msg = SKIP;
      if (r < 0.14) msg = { t: 'join', dev, grp: 1 + Math.floor(rng() * 14) - 1 };
      else if (r < 0.22) msg = { t: 'claim', dev, co: rng() < 0.9 ? pick(COS) : 'zzz' };
      else if (r < 0.42) msg = { t: 'propose', dev, to: pick(COS), kind: rng() < 0.95 ? pick(KIND_IDS) : 'nope' };
      else if (r < 0.66) msg = { t: 'vote', dev, yes: rng() < 0.6, ...(rng() < 0.3 ? { ballot: 'b' + Math.floor(rng() * 40) } : {}) };
      else if (r < 0.72) msg = { t: 'investigate', dev, co: pick(COS) };
      else if (r < 0.76) msg = { t: 'leave', dev };
      else if (r < 0.80) s = setConnected(s, dev, rng() < 0.5, now);
      else if (r < 0.83) msg = { t: 'drill', dev, picks: { acquire: { pro: 1, con: 2 }, merge: { pro: 0, con: 0 }, ally: { pro: 3, con: 3 } }, final: pick(['acquire', 'merge', 'ally', 'x']) };
      else if (r < 0.86) msg = { t: 'admin', op: pick(['deal', 'cancelDeal', 'addTime', 'pause', 'resume', 'reveal', 'claim', 'unclaim', 'kick', 'accept']), from: pick(COS), to: pick(COS), kind: pick(KIND_IDS), seconds: pick([30, -30, 'x']), deal: 'd' + Math.floor(rng() * 8), grp: 1 + Math.floor(rng() * 12), co: pick(COS), dev, target: dev, offer: 'o' + Math.floor(rng() * 10) };
      else if (r < 0.875) msg = { t: 'admin', op: 'step', step: Math.floor(rng() * 10) - 1 };
      else if (r < 0.885) msg = { t: 'admin', op: 'bots', on: rng() < 0.5, groups: Math.floor(rng() * 14) };
      else if (r < 0.89) msg = { t: 'admin', op: 'reset' };
      else if (r < 0.95) s = tick(s, now);
      else msg = pick([null, 7, 'x', { t: 'join' }, { t: {} }, { t: 'vote', dev: {} }, { t: 'admin', op: {} }, { t: 'propose', dev, to: [], kind: {} }]);
      if (msg !== SKIP) assert.doesNotThrow(() => { s = handle(s, msg, now).state; });
      if (s.deals.length) stats.deals++;
      stats.passed += s.ballots.filter((b) => b.status === 'passed').length > 0 ? 1 : 0;
      if (i % 50 === 0) {
        check(s);
        for (const d of devs) JSON.parse(JSON.stringify(viewFor(s, d, now)));
        JSON.parse(JSON.stringify(presenterView(s, now)));
        const text = JSON.stringify(s);
        assert.ok(text.length < 120000, 'state size ' + text.length);
        s = JSON.parse(text);                      // the Durable Object does this between messages
        const at = nextAlarm(s);
        assert.ok(at === null || Number.isFinite(at));
        assert.ok(s.seq >= lastSeq || s.gen > 1);
        lastSeq = s.seq;
      }
    }
    check(s);
  }
  assert.ok(stats.deals > 200 && stats.passed > 200, 'the fuzz reaches deals and passed votes: ' + JSON.stringify(stats));
});
