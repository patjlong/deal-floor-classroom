// Round 5 play fixes: an offer to my team that ends with no vote of ours gets a toast; no new offer while the
// team's offer is out; the Board's own Regulatory issues card; a checked Poor due diligence card on the DD phone;
// the Integration Lead's "No fit". Written by the play fixer in deal-floor-qa/fix-play-r5, moved here in hardening
// round 5.5 (repo-relative imports). Run: node --test tests/play-r5.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import * as E from '../shared/engine.js';
import * as L from '../play/logic.js';
import { nudges, foundPick } from '../play/intel.js';

const T = 1000000;
let n = 0;
const go = (s, msg, now = T) => E.reduce(s, { id: 'r5p' + ++n, ...msg }, now);
const dev = (g, i) => 'g' + g + 'p' + i;
const nameOf = (id) => (DATA.COMPANIES.find((c) => c.id === id) || {}).name || 'They';

// Mirror of play.js logToasts' bookkeeping: what the target phone would toast between two views.
function toastBetween(before, after) {
  const prev = (before.floor && before.floor.incoming || []).map((b) => ({ id: b.id, from: b.from }));
  const seen = before.log.reduce((m, e) => Math.max(m, e.id), 0);
  const fresh = after.log.filter((e) => e.id > seen);
  return L.offerGoneLine(prev, after, fresh, nameOf);
}

function game() {
  let s = E.createGame(DATA);
  // group 1 Spotify (1 player), group 2 Poppi (2 players), group 3 Celsius (1 player)
  for (const [grp, size, co] of [[1, 1, 'spotify'], [2, 2, 'poppi'], [3, 1, 'celsius']]) {
    for (let i = 1; i <= size; i++) s = go(s, { t: 'join', dev: dev(grp, i), grp });
    s = go(s, { t: 'claim', dev: dev(grp, 1), co });
  }
  return E.setPhase(s, 'deal', T);
}

test('sender takes its offer back (a newer offer): both target phones are told, even the one that tapped Accept', () => {
  let s = game();
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'poppi', kind: 'contract' }, T + 1000);
  s = go(s, { t: 'vote', dev: dev(2, 2), yes: true }, T + 2000);   // 1 of 2: still open
  const b1 = E.viewFor(s, dev(2, 1), T + 2100);
  const b2 = E.viewFor(s, dev(2, 2), T + 2100);
  assert.equal(b1.floor.incoming.length, 1);
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'celsius', kind: 'contract' }, T + 3000);   // engine replaces it
  const a1 = E.viewFor(s, dev(2, 1), T + 3100);
  const a2 = E.viewFor(s, dev(2, 2), T + 3100);
  assert.equal(a1.floor.incoming.length, 0, 'the sheet is gone');
  assert.equal(toastBetween(b1, a1), 'Spotify took back its offer.');
  assert.equal(toastBetween(b2, a2), 'Spotify took back its offer.');
});

test('sender makes another deal: the other target is told "<Sender> made another deal."', () => {
  let s = game();
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'celsius', kind: 'contract' }, T + 1000);   // Spotify -> Celsius
  const before = E.viewFor(s, dev(3, 1), T + 1100);
  assert.equal(before.vote.type, 'incoming');
  s = go(s, { t: 'propose', dev: dev(2, 1), to: 'spotify', kind: 'contract' }, T + 2000);   // Poppi -> Spotify
  s = go(s, { t: 'vote', dev: dev(2, 2), yes: true }, T + 2100);
  const mid = E.viewFor(s, dev(1, 1), T + 2200);
  const inc = mid.floor.incoming.find((b) => b.from === 'poppi');
  assert.ok(inc, 'Spotify sees the Poppi offer');
  s = go(s, { t: 'vote', dev: dev(1, 1), yes: true, ballot: inc.id }, T + 2500);
  assert.ok(s.deals.length === 1, 'Spotify + Poppi deal');
  const after = E.viewFor(s, dev(3, 1), T + 2600);
  assert.equal(after.floor.incoming.length, 0);
  assert.equal(toastBetween(before, after), 'Spotify made another deal.');
});

test('no "took back" toast when the offer ended by our own vote, by a decline, or when we made the deal', () => {
  let s = game();
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'poppi', kind: 'contract' }, T + 1000);
  const before = E.viewFor(s, dev(2, 1), T + 1100);
  s = go(s, { t: 'vote', dev: dev(2, 1), yes: false }, T + 1500);
  s = go(s, { t: 'vote', dev: dev(2, 2), yes: false }, T + 1600);   // declined
  assert.equal(toastBetween(before, E.viewFor(s, dev(2, 1), T + 1700)), null);
  // a new offer, accepted: the target phone has a deal now (Deal made screen speaks)
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'poppi', kind: 'contract' }, T + 2000);
  const b2 = E.viewFor(s, dev(2, 1), T + 2100);
  s = go(s, { t: 'vote', dev: dev(2, 1), yes: true }, T + 2200);
  s = go(s, { t: 'vote', dev: dev(2, 2), yes: true }, T + 2300);
  assert.equal(toastBetween(b2, E.viewFor(s, dev(2, 1), T + 2400)), null);
  // a log that may have dropped events never reads as "took back" (play.js passes prev = [] then)
  const v = E.viewFor(s, dev(3, 1), T + 2500);
  assert.equal(L.offerGoneLine([], { ...v, deal: null, floor: { incoming: [] } }, [], nameOf), null);
});

test('time out on an incoming offer: the vote result explains it, no "took back"', () => {
  let s = game();
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'poppi', kind: 'contract' }, T + 1000);
  const before = E.viewFor(s, dev(2, 1), T + 1100);
  s = E.tick(s, T + 17000);
  const after = E.viewFor(s, dev(2, 1), T + 17100);
  assert.equal(after.floor.incoming.length, 0);
  assert.equal(toastBetween(before, after), null);
});

test('dock: while our offer is out there is no "Try a different offer", just a disabled wait', () => {
  let s = game();
  s = go(s, { t: 'propose', dev: dev(1, 1), to: 'poppi', kind: 'contract' }, T + 1000);
  const f = E.viewFor(s, dev(1, 1), T + 1100).floor;
  assert.ok(f.pendingOut && f.canPropose, 'engine still allows it: the phone must not offer it');
  assert.deepEqual(L.offerDock(f), { label: 'Waiting for Poppi...', off: true, note: null });
  assert.deepEqual(L.offerDock({ canPropose: true, pendingOut: null }), { label: 'Make an offer', off: false, note: null });
  assert.equal(L.offerDock({ canPropose: false }).label, 'Your team is voting...');
  // the offer ends (Poppi says no): the dock is back
  s = go(s, { t: 'vote', dev: dev(2, 1), yes: false }, T + 1500);
  s = go(s, { t: 'vote', dev: dev(2, 2), yes: false }, T + 1600);
  assert.equal(L.offerDock(E.viewFor(s, dev(1, 1), T + 1700).floor).label, 'Make an offer');
});

test('Board on an Uber BUY or MERGE: red "Board: Regulatory issues", never the green light', () => {
  const board = (co) => ({ intel: { board: E.roleIntel(DATA, co, 'board') } });
  const term = DATA.TERMS.regulatory;
  for (const kind of ['buy', 'merge']) {
    assert.deepEqual(nudges(board('uber'), 'waymo', kind), [{ cls: 'bad', text: 'Board: ' + term }], kind);
    // the engine agrees: the reveal takes the card
    assert.ok(E.scoreDeal(DATA, { a: 'uber', b: 'waymo', kind }).risks.some((r) => r.co === 'uber' && r.term === 'regulatory'));
    // an incoming Uber BUY (Uber is the buyer) hits too: the card has no side rule
    assert.deepEqual(nudges(board('uber'), 'waymo', kind, 'a'), [{ cls: 'bad', text: 'Board: ' + term }]);
  }
  assert.deepEqual(nudges(board('uber'), 'doordash', 'buy'), [{ cls: 'bad', text: 'Board: regulators block this' }]);
  assert.deepEqual(nudges(board('uber'), 'waymo', 'contract'), [], 'the card is not triggered by a contract');
  // a phone with the CEO tab too gets one chip, the CEO's "Our own risk", not two
  const both = { intel: { board: E.roleIntel(DATA, 'uber', 'board'), ceo: E.roleIntel(DATA, 'uber', 'ceo') } };
  assert.deepEqual(nudges(both, 'waymo', 'buy').map((x) => x.text), ['Our own risk: ' + term]);
  // every Board chip on a deal that scores a team's own regulatory card is red
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) {
    if (a.id === b.id) continue;
    for (const kind of ['buy', 'merge']) {
      const sc = E.scoreDeal(DATA, { a: a.id, b: b.id, kind });
      if (!sc.risks.some((r) => r.co === a.id && r.term === 'regulatory')) continue;
      for (const x of nudges(board(a.id), b.id, kind)) assert.equal(x.cls, 'bad', a.id + ' ' + kind + ' ' + b.id + ': ' + x.text);
    }
  }
  // a team without that card still gets the plain green light
  assert.deepEqual(nudges(board('waymo'), 'uber', 'buy'), [{ cls: 'good', text: 'Board: not blocked' }]);
});

test('Due Diligence lead: a checked diligence card reads "Due Diligence found it", other cards keep their term', () => {
  const dd = E.roleIntel(DATA, 'spotify', 'dd', { investigated: ['poppi', 'uber'], limit: 2 });
  const poppi = dd.picks.find((p) => p.co === 'poppi');
  assert.equal(poppi.label, DATA.TERMS.diligence, 'the engine gives the video term');
  assert.equal(foundPick(poppi).label, E.KNOWN_DILIGENCE_LABEL);
  assert.equal(foundPick(poppi).text, poppi.text, 'same card text from data.js');
  const uber = dd.picks.find((p) => p.co === 'uber');
  assert.equal(foundPick(uber).label, DATA.TERMS.regulatory);
});

test('Integration Lead: a company with no fit gets a red "Fit: none" hint, never "Fit: 0 stars"', () => {
  const integ = (co) => ({ intel: { integ: E.roleIntel(DATA, co, 'integ') } });
  let zeros = 0;
  for (const a of DATA.COMPANIES) {
    const v = integ(a.id);
    for (const r of v.intel.integ.rows) {
      const chips = nudges(v, r.co, 'contract');
      if (r.stars === 0) { zeros++; assert.deepEqual(chips, [{ cls: 'bad', text: 'Fit: none' }], a.id + ' ' + r.co); }
      else assert.ok(/^Fit: [1-5] stars?$/.test(chips[0].text), a.id + ' ' + r.co + ': ' + chips[0].text);
    }
  }
  assert.ok(zeros > 0, 'some pair has no fit (Spotify and Celsius)');
});
