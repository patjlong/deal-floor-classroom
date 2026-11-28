// Round 5 logic fixes that live in the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import { canBuy, canMerge, scoreDeal, createGame, reduce, handle, setPhase, tick, viewFor, roleIntel, ERR } from '../shared/engine.js';

// Every ordered pair where both BUY and MERGE are allowed and at least one of them does not fail.
function buyVsMerge() {
  const out = { buy: [], merge: [], tie: [] };
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) {
    if (a.id === b.id || !canBuy(a, b, DATA) || !canMerge(a, b, DATA)) continue;
    const buy = scoreDeal(DATA, { a: a.id, b: b.id, kind: 'buy' }).value;
    const merge = scoreDeal(DATA, { a: a.id, b: b.id, kind: 'merge' }).value;
    if (Math.max(buy, merge) < 0) continue;
    out[buy > merge ? 'buy' : merge > buy ? 'merge' : 'tie'].push(a.id + '>' + b.id);
  }
  return out;
}

test('r5 scoring: BUY vs MERGE is a trade-off, not "always merge"', () => {
  const w = buyVsMerge();
  const decided = w.buy.length + w.merge.length;
  assert.ok(decided >= 10, 'pairs: ' + JSON.stringify(w));
  // each kind is the better pick in at least a third of the pairs that matter
  assert.ok(w.buy.length >= decided / 3, 'BUY wins ' + w.buy.length + ' of ' + decided);
  assert.ok(w.merge.length >= decided / 3, 'MERGE wins ' + w.merge.length + ' of ' + decided);
});

test('r5 scoring: BUY wins a big fit; MERGE wins when the buyer carries an Overpayment card', () => {
  const v = (a, b, kind) => scoreDeal(DATA, { a, b, kind }).value;
  // Uber and Waymo: a big fit and no Overpayment card, so owning it outright pays for the premium
  assert.ok(v('uber', 'waymo', 'buy') > v('uber', 'waymo', 'merge'));
  // Coca-Cola's card is Overpayment ("Paid ~$5B for Costa Coffee"): it hits a BUY, never a MERGE
  const cokeBuy = scoreDeal(DATA, { a: 'coca-cola', b: 'waymo', kind: 'buy' });
  assert.ok(cokeBuy.risks.some((r) => r.term === 'overpay'));
  assert.ok(v('coca-cola', 'waymo', 'merge') > v('coca-cola', 'waymo', 'buy'));
});

// ---------- r5: no proposal while the team votes on an incoming offer ----------

test('r5 vote queue: a player who voted on an incoming offer cannot start a proposal until that vote ends', () => {
  const T = 1000000;
  let n = 0;
  const ap = (s, msg, now) => reduce(s, { id: 'r5q' + ++n, ...msg }, now);
  const dev = (g, i) => 'g' + g + 'p' + i;
  let s = createGame(DATA);
  for (const [g, size, co] of [[1, 1, 'nike'], [2, 3, 'skims'], [3, 1, 'uber']]) {
    for (let i = 1; i <= size; i++) s = ap(s, { t: 'join', dev: dev(g, i), grp: g }, T);
    s = ap(s, { t: 'claim', dev: dev(g, 1), co }, T);
  }
  s = setPhase(s, 'deal', T);
  s = ap(s, { t: 'propose', dev: dev(1, 1), to: 'skims', kind: 'contract' }, T + 1000);   // Nike offers Skims a contract
  assert.equal(s.ballots.filter((b) => b.status === 'open' && b.grp === 2 && b.type === 'incoming').length, 1);
  s = ap(s, { t: 'vote', dev: dev(2, 3), yes: false }, T + 1500);
  const v3 = viewFor(s, dev(2, 3));
  assert.equal(v3.screen, 'floor');
  assert.equal(v3.floor.canPropose, false, 'Make an offer is off while the team still votes on the offer');
  const r = handle(s, { id: 'r5q' + ++n, t: 'propose', dev: dev(2, 3), to: 'poppi', kind: 'contract' }, T + 2000);
  assert.equal(r.reason, ERR.votingNow);
  s = r.state || s;
  assert.equal(s.ballots.filter((b) => b.type === 'propose' && b.grp === 2).length, 0, 'no proposal ballot made');
  // the offer times out (1 NO of 3): Skims declines, and only then can the team propose
  s = tick(s, T + 16100);
  assert.equal(s.ballots.filter((b) => b.status === 'open' && b.grp === 2).length, 0);
  assert.equal(viewFor(s, dev(2, 3)).floor.canPropose, true);
  s = ap(s, { t: 'propose', dev: dev(2, 3), to: 'poppi', kind: 'contract' }, T + 17000);
  const b = s.ballots.find((x) => x.type === 'propose' && x.grp === 2 && x.status === 'open');
  assert.ok(b, 'proposal opens after the offer vote');
  assert.equal(b.expiresAt, T + 17000 + 15000);
  assert.equal(viewFor(s, dev(2, 1)).vote.id, b.id, 'teammates see it at once with the full 15 s');
  assert.equal(s.deals.length, 0);
});

test('r5 integration: a company with no fit shows 0 stars, never "1 star"', () => {
  const i = roleIntel(DATA, 'spotify', 'integ');
  for (const co of ['celsius', 'uber']) {
    const r = i.rows.find((x) => x.co === co);
    assert.equal(r.fit, 0, co);
    assert.equal(r.stars, 0, co);
  }
  for (const c of DATA.COMPANIES) {
    for (const r of roleIntel(DATA, c.id, 'integ').rows) {
      if (r.fit <= 0) assert.equal(r.stars, 0, c.id + ' ' + r.co);
      else assert.ok(r.stars >= 1 && r.stars <= 5, c.id + ' ' + r.co);
    }
  }
});
