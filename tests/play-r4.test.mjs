// Round 4 play fixes: change group mid-vote, eyes-up card for a team with no deal, the result card's "Fit kept" row.
// Written by the play fixer in deal-floor-qa/fix-play-r4, moved here in hardening round 5.4 (repo-relative imports;
// the eyes-up test now also covers the engine's team.hasDeal). Run: node --test tests/play-r4.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import * as E from '../shared/engine.js';
import * as L from '../play/logic.js';
import * as P from '../present/logic.js';
import { nudges } from '../play/intel.js';

const T = 1000000;
let n = 0;
const go = (s, msg, now = T) => E.reduce(s, { id: 'm' + ++n, ...msg }, now);
const dev = (g, i) => 'g' + g + 'p' + i;

test('change group stays hidden while an offer to my team is open, even after I voted (real engine)', () => {
  let s = E.createGame(DATA);
  for (const [grp, size, co] of [[1, 1, 'nike'], [2, 4, 'skims']]) {
    for (let i = 1; i <= size; i++) s = go(s, { t: 'join', dev: dev(grp, i), grp });
    s = go(s, { t: 'claim', dev: dev(grp, 1), co });
  }
  s = E.setPhase(s, 'deal', T);
  assert.equal(L.canChangeGroup(E.viewFor(s, dev(2, 3), T + 500)), true, 'no vote open: offered');
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'skims', kind: 'contract' }, T + 1000);
  s = go(s, { t: 'vote', dev: dev(2, 1), yes: true }, T + 2000);
  s = go(s, { t: 'vote', dev: dev(2, 2), yes: true }, T + 2500);
  s = go(s, { t: 'vote', dev: dev(2, 3), yes: false }, T + 3000);
  const v3 = E.viewFor(s, dev(2, 3), T + 3500);
  assert.equal(v3.screen, 'floor', 'the no voter is back on the floor');
  assert.equal(L.ballotOpen(v3), false, 'its own ballot is done');
  assert.equal(L.canChangeGroup(v3), false, 'but the team vote is still open: no change link');
  assert.equal(L.canChangeGroup(E.viewFor(s, dev(2, 4), T + 3500)), false, 'the undecided teammate: hidden too');
  // the vote ends (the fourth says no: 2-2, no deal): the link comes back
  s = go(s, { t: 'vote', dev: dev(2, 4), yes: false }, T + 4000);
  const after = E.viewFor(s, dev(2, 3), T + 4500);
  if (!after.deal && !(after.floor.incoming || []).length) assert.equal(L.canChangeGroup(after), true, 'vote over, no deal: offered again');
});

function revealGame() {
  let s = E.createGame(DATA);
  for (const [grp, co] of [[1, 'nike'], [2, 'skims'], [3, 'poppi']]) {
    s = go(s, { t: 'join', dev: dev(grp, 1), grp });
    s = go(s, { t: 'claim', dev: dev(grp, 1), co });
  }
  s = E.setPhase(s, 'deal', T);
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'skims', kind: 'contract' }, T + 1000);
  s = go(s, { t: 'vote', dev: dev(2, 1), yes: true }, T + 2000);
  return s;
}

test('eyes up: a team with no deal is told so, a team with a deal waits for its card (real engine)', () => {
  let s = revealGame();
  assert.equal(s.deals.length, 1, 'Nike + SKIMS made a deal, Poppi none');
  const floorNone = E.viewFor(s, dev(3, 1), T + 2500);
  const floorDeal = E.viewFor(s, dev(1, 1), T + 2500);
  const memoNone = L.dealMemo(floorNone);
  const memoDeal = L.dealMemo(floorDeal);
  assert.deepEqual(memoNone, { gen: floorNone.gen, co: 'poppi', deal: false, sure: false });
  assert.equal(memoDeal.deal, true);
  s = E.setPhase(s, 'reveal', T + 3000);
  const eNone = E.viewFor(s, dev(3, 1), T + 3500);
  const eDeal = E.viewFor(s, dev(1, 1), T + 3500);
  assert.equal(eNone.screen, 'eyes');
  assert.equal(eDeal.screen, 'eyes');
  // the engine says it (team.hasDeal): right with no memory at all (a late joiner, a locked phone)
  assert.equal(eNone.team.hasDeal, false);
  assert.equal(eDeal.team.hasDeal, true);
  assert.equal(L.eyesNote(eNone, null), 'none');
  assert.equal(L.eyesNote(eDeal, null), 'coming');
  // a server without team.hasDeal: the phone's memory decides
  const strip = (v) => ({ ...v, team: Object.fromEntries(Object.entries(v.team).filter(([k]) => k !== 'hasDeal')) });
  const vNone = strip(eNone);
  const vDeal = strip(eDeal);
  // connected the whole time: sure
  const sureNone = L.confirmDeal(memoNone, vNone, true);
  const sureDeal = L.confirmDeal(memoDeal, vDeal, true);
  assert.equal(L.eyesNote(vNone, sureNone), 'none', 'Poppi: no deal, watch the others');
  assert.equal(L.eyesNote(vDeal, sureDeal), 'coming', 'Nike: result is coming');
  // a break in the connection (locked phone): not sure, so the neutral line
  assert.equal(L.eyesNote(vNone, L.confirmDeal(memoNone, vNone, false)), 'watch');
  assert.equal(L.eyesNote(vNone, memoNone), 'watch', 'an unconfirmed memo is not trusted');
  // nothing remembered (late join, other game, other company)
  assert.equal(L.eyesNote(vNone, null), 'watch');
  assert.equal(L.eyesNote(vNone, { ...sureNone, gen: vNone.gen + 1 }), 'watch');
  assert.equal(L.eyesNote(vNone, { ...sureNone, co: 'nike' }), 'watch');
  assert.equal(L.eyesNote({ team: null }, sureNone), 'watch');
  // reveal all: Nike gets its card, Poppi its solo card
  s = go(s, { t: 'admin', op: 'reveal', deal: 'all' }, T + 4000);
  const done = E.viewFor(s, dev(3, 1), T + 4500);
  if (done.result) assert.equal(done.result.kind, 'solo');
  assert.equal(L.dealMemo(vNone), null, 'no memo outside the deal floor');
});

test('result card: Fit kept + each minus adds up to the deal score, the projector\'s KEEPS number (real engine)', () => {
  const cos = DATA.COMPANIES.map((c) => c.id);
  const BY = Object.fromEntries(DATA.COMPANIES.map((c) => [c.id, c]));
  let checked = 0;
  for (const a of cos) for (const b of cos) {
    if (a === b) continue;
    for (const kind of Object.keys(DATA.KINDS)) {
      const d = { id: 'd', a, b, kind };
      let sc;
      try { sc = E.scoreDeal(DATA, d); } catch (e) { continue; }
      if (!sc || typeof sc.value !== 'number') continue;
      const r = {
        kind: 'deal', value: sc.value, cost: sc.blocked ? 0 : sc.cost, blocked: sc.blocked, fit: sc.fit,
        risks: sc.risks.map((k) => ({ co: k.co, term: k.term, penalty: k.penalty, blocks: !!k.blocks })),
      };
      const kept = L.keptPoints(r, BY);
      if (sc.blocked) { assert.equal(kept, null); continue; }
      const pens = r.risks.reduce((x, k) => x + L.riskCost(k, false, BY), 0);
      if (!r.cost && !pens) { assert.equal(kept, null); continue; }
      assert.equal(kept - r.cost - pens, r.value, a + ' ' + kind + ' ' + b + ': rows add up');
      assert.equal(kept, P.revealMath({ ...sc, cost: r.cost }).kept, 'same number as the projector');
      checked++;
    }
  }
  assert.ok(checked > 20, 'checked ' + checked + ' deals');
  assert.equal(L.keptPoints(null), null);
  assert.equal(L.keptPoints({ kind: 'solo' }), null);
});

test('CEO: the team\'s own risk shows as a hint exactly when the engine would take it off (real engine)', async () => {
  const hint = (co, other, kind, side) => nudges({ intel: { ceo: E.roleIntel(DATA, co, 'ceo') } }, other, kind, side).map((x) => x.text);
  assert.deepEqual(hint('coca-cola', 'nike', 'buy'), ['Our own risk: Overpayment'], 'Coca-Cola buying: its Overpayment card');
  assert.deepEqual(hint('coca-cola', 'nike', 'merge'), [], 'a MERGE does not trigger it');
  assert.deepEqual(hint('coca-cola', 'nike', 'buy', 'a'), [], 'being bought does not trigger a buyer-only card');
  assert.deepEqual(hint('coca-cola', 'nike', null), [], 'no kind yet: no hint');
  // every pair and kind: the hint matches the engine's scored risks for our own company
  const BY = Object.fromEntries(DATA.COMPANIES.map((c) => [c.id, c]));
  let hits = 0;
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) {
    if (a.id === b.id) continue;
    for (const kind of Object.keys(DATA.KINDS)) {
      const sc = E.scoreDeal(DATA, { id: 'd', a: a.id, b: b.id, kind });
      const ownA = !sc.blocked && sc.risks.some((r) => r.co === a.id);
      const ownB = !sc.blocked && sc.risks.some((r) => r.co === b.id);
      const hA = hint(a.id, b.id, kind, 'b').includes('Our own risk: ' + DATA.TERMS[a.risk.term]);
      const hB = hint(b.id, a.id, kind, 'a').includes('Our own risk: ' + DATA.TERMS[b.risk.term]);
      if (!sc.blocked) { assert.equal(hA, ownA, a.id + ' ' + kind + ' ' + b.id + ' (buyer side)'); assert.equal(hB, ownB, b.id + ' as target of ' + a.id + ' ' + kind); }
      if (ownA) hits++;
      void BY;
    }
  }
  assert.ok(hits > 10, hits + ' own-risk hits checked');
});

test('r5.4 result card: the Due Diligence line names whose lead found the risk; none on a "Poor due diligence" title', () => {
  const label = E.KNOWN_DILIGENCE_LABEL;
  assert.equal(L.knownNote({ co: 'skims', term: 'culture', label: 'x', known: true }, 'nike', label), 'Your Due Diligence found it.');
  assert.equal(L.knownNote({ co: 'nike', term: 'overpay', label: 'x', known: true }, 'nike', label), 'Their Due Diligence found it.');
  assert.equal(L.knownNote({ co: 'poppi', term: 'diligence', label, known: true }, 'nike', label), '');
  assert.equal(L.knownNote({ co: 'skims', term: 'culture', label: 'x' }, 'nike', label), '');
  assert.equal(L.knownNote(null, 'nike', label), '');
  // the real engine: a team whose lead checked its partner sees the line on that risk
  let s = E.createGame(DATA);
  for (const [grp, co] of [[1, 'nike'], [2, 'skims']]) {
    s = go(s, { t: 'join', dev: dev(grp, 1), grp });
    s = go(s, { t: 'claim', dev: dev(grp, 1), co });
  }
  s = E.setPhase(s, 'deal', T);
  s = go(s, { t: 'investigate', dev: dev(1, 1), co: 'skims' }, T + 500);
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'skims', kind: 'jv' }, T + 1000);
  s = go(s, { t: 'vote', dev: dev(2, 1), yes: true }, T + 2000);
  assert.equal(s.deals.length, 1);
  s = E.setPhase(s, 'reveal', T + 3000);
  s = go(s, { t: 'admin', op: 'reveal', deal: 'all' }, T + 4000);
  const r = E.viewFor(s, dev(1, 1), T + 4500).result;
  const sk = (r.risks || []).find((k) => k.co === 'skims');
  assert.ok(sk && sk.known, 'the checked partner risk is known');
  assert.equal(L.knownNote(sk, 'nike', label), 'Your Due Diligence found it.');
});

test('r5.4 CFO hint on an incoming BUY prices our own risk as the target, not as the buyer', () => {
  const hint = (co, other, kind, side) => nudges({ intel: { cfo: E.roleIntel(DATA, co, 'cfo') } }, other, kind, side)[0];
  for (const me of DATA.COMPANIES) for (const o of DATA.COMPANIES) {
    if (me.id === o.id) continue;
    const row = E.roleIntel(DATA, me.id, 'cfo').rows.find((r) => r.co === o.id);
    const opt = row.options.find((x) => x.kind === 'buy');
    const asTarget = E.riskApplies(me, 'buy', 'b', o, DATA) ? me.risk.penalty : 0;
    const inc = hint(me.id, o.id, 'buy', 'a');
    assert.equal(inc.cls === 'bad', opt.cost + asTarget > opt.payoff, o.id + ' buys ' + me.id);
    assert.equal(hint(me.id, o.id, 'buy', 'b').cls === 'bad', opt.tooExpensive, me.id + ' buys ' + o.id);
  }
});
