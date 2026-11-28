// Unit tests for the phone's pure rules in play/logic.js (double-tap guard, pick sheet, votes, role card, wording, Back).
// Run: node --test tools/play-logic.test.mjs   (no server needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../play/logic.js';
import { KINDS } from '../shared/data.js';
import * as DATA_ALL from '../shared/data.js';
import { roleIntel } from '../shared/engine.js';
import { nudges } from '../play/intel.js';

const tap = (x, y, extra) => ({ trusted: true, detail: 1, x, y, ...extra });

test('tap guard: a second tap at the same spot right after a screen change is swallowed', () => {
  const lock = L.makeTapLock(1000, { x: 195, y: 620, t: 900 });
  assert.equal(L.tapBlocked(lock, tap(195, 620), 1120), true, 'double tap 120 ms later');
  assert.equal(L.tapBlocked(lock, tap(200, 640), 1300), true, 'a thumb a few px off');
  assert.equal(L.tapBlocked(lock, tap(195, 620), 1000 + L.TAP_LOCK_TAP_MS), false, 'after the lock ends');
  assert.equal(L.tapBlocked(lock, tap(195, 300), 1120), false, 'a tap somewhere else is fine');
  assert.equal(L.tapBlocked(lock, tap(195, 620, { trusted: false }), 1120), false, 'script clicks (tests) pass');
  assert.equal(L.tapBlocked(lock, tap(195, 620, { detail: 0 }), 1120), false, 'keyboard clicks pass');
  assert.equal(L.tapBlocked(null, tap(1, 1), 0), false);
});

test('tap guard: a slow "tap twice to be sure" (450 and 600 ms) is still swallowed after a tap-caused change', () => {
  // first tap: finger-down at 1000, its click renders the new screen at 1060
  const lock = L.makeTapLock(1060, { x: 195, y: 620, t: 1000 });
  assert.equal(L.tapBlocked(lock, tap(195, 620), 1000 + 450 + 60), true, '450 ms gap');
  assert.equal(L.tapBlocked(lock, tap(197, 618), 1000 + 600 + 60), true, '600 ms gap');
  assert.ok(L.TAP_LOCK_TAP_MS >= 800 && L.TAP_LOCK_MS === 400, 'tap-caused 800 ms, server-pushed stays 400 ms');
  assert.equal(L.tapBlocked(L.makeTapLock(1060, null), tap(195, 620), 1060 + 450), false, 'a server-pushed lock is still short');
});

test('send screens: a press counts only when its finger-down came 700 ms after the screen appeared', () => {
  const shown = 5000;
  for (const key of ['propose:ally', 'drill:final']) {
    const armed = L.armAt(key, shown);
    assert.equal(armed, shown + L.FRESH_PRESS_MS, key);
    assert.equal(L.pressTooSoon(armed, tap(195, 620), shown - 60), true, key + ': the tap that opened the screen');
    assert.equal(L.pressTooSoon(armed, tap(195, 620), shown + 390), true, key + ': second tap 450 ms after the first');
    assert.equal(L.pressTooSoon(armed, tap(40, 300), shown + 540), true, key + ': 600 ms, even off to the side');
    assert.equal(L.pressTooSoon(armed, tap(195, 620), shown + L.FRESH_PRESS_MS), false, key + ': a fresh press after reading');
    assert.equal(L.pressTooSoon(armed, tap(195, 620, { trusted: false }), shown), false, key + ': script clicks pass');
    assert.equal(L.pressTooSoon(armed, tap(195, 620, { detail: 0 }), shown), false, key + ': keyboard clicks pass');
    assert.equal(L.pressTooSoon(armed, tap(195, 620), undefined), false, key + ': no finger-down seen');
  }
  for (const key of ['propose:kind', 'propose:company', 'floor', 'drill:acquire', 'drill:sent', 'pick']) {
    assert.equal(L.armAt(key, shown), 0, key + ' sends nothing on one tap: no extra guard');
    assert.equal(L.pressTooSoon(L.armAt(key, shown), tap(1, 1), shown), false);
  }
  assert.ok(L.FRESH_PRESS_MS >= 650 && L.FRESH_PRESS_MS <= L.TAP_LOCK_TAP_MS);
});

test('offer toast: a team vote, an offer sent at once, or nothing when the Computer made the deal', () => {
  const sent = { to: 'pepsico', gen: 3, logId: 10 };
  const log = [{ id: 9, type: 'deal' }, { id: 11, type: 'propose', to: 'pepsico' }];
  const base = { gen: 3, log, floor: { proposal: null, pendingOut: null } };
  assert.equal(L.offerSentToast(sent, { ...base, log: [{ id: 9, type: 'propose', to: 'pepsico' }] }), undefined, 'view from before the offer: wait');
  assert.equal(L.offerSentToast(sent, { ...base, floor: { proposal: { type: 'propose', to: 'pepsico' } } }), 'Sent to your team’s vote!');
  assert.equal(L.offerSentToast(sent, { ...base, floor: { pendingOut: { to: 'pepsico', toName: 'PepsiCo' } } }), 'Offer sent to PepsiCo.', 'alone in the group: no vote');
  assert.equal(L.offerSentToast(sent, { ...base, deal: { house: true } }), null, 'house deal at once: the Deal made screen speaks');
  assert.equal(L.offerSentToast(sent, base), null, 'the offer already ended: the log toast says why');
  assert.equal(L.offerSentToast(sent, { ...base, gen: 4 }), null, 'new game');
  assert.equal(L.maxLogId({ log }), 11);
  assert.equal(L.maxLogId(null), 0);
});

test('offer toast in the real engine: solo to the Computer says nothing, solo to a team says "Offer sent", a team says "vote"', async () => {
  const DATA = await import('../shared/data.js');
  const E = await import('../shared/engine.js');
  const T0 = 1000000;
  let n = 0;
  const go = (st, msg, t) => E.reduce(st, { id: 'm' + (++n), ...msg }, t);
  let s = E.createGame(DATA);
  s = go(s, { t: 'join', dev: 'solo', grp: 1 }, T0);
  s = go(s, { t: 'claim', dev: 'solo', co: 'nike' }, T0);
  s = go(s, { t: 'join', dev: 'b1', grp: 2 }, T0);
  s = go(s, { t: 'join', dev: 'b2', grp: 2 }, T0);
  s = go(s, { t: 'claim', dev: 'b1', co: 'skims' }, T0);
  s = E.setPhase(s, 'deal', T0);
  const offer = (st, devId, to, kind) => {
    const v0 = E.viewFor(st, devId, T0 + 1000);
    const sent = { to, gen: v0.gen, logId: L.maxLogId(v0) };
    const st2 = go(st, { t: 'propose', dev: devId, to, kind }, T0 + 1000);
    return { st: st2, text: L.offerSentToast(sent, E.viewFor(st2, devId, T0 + 1100)) };
  };
  // a team of two: a vote opens
  const team = offer(s, 'b1', 'nike', 'contract');
  assert.equal(team.text, 'Sent to your team’s vote!');
  // alone, to another group's company: no vote, the offer goes out at once
  const toTeam = offer(s, 'solo', 'skims', 'contract');
  assert.equal(toTeam.text, 'Offer sent to Skims.');
  // alone, to a Computer company: the deal is made at once
  const house = E.viewFor(s, 'solo', T0 + 1000).floor.targets.find((t) => t.status === 'house' && t.kinds.includes('contract'));
  assert.ok(house, 'a house company that takes a contract');
  const h = offer(s, 'solo', house.co, 'contract');
  assert.ok(E.viewFor(h.st, 'solo', T0 + 1100).deal, 'deal made at once');
  assert.equal(h.text, null);
});

test('tap guard: a change pushed by the server locks the whole screen briefly', () => {
  const lock = L.makeTapLock(5000, { x: 10, y: 10, t: 1000 });   // last finger-down long ago
  assert.equal(lock.x, null);
  assert.equal(L.tapBlocked(lock, tap(300, 500), 5100), true);
  assert.equal(L.tapBlocked(lock, tap(300, 500), 5000 + L.TAP_LOCK_MS + 1), false);
  assert.equal(L.makeTapLock(5000, null).x, null);
});

test('pick sheet closes when another group takes that company', () => {
  const view = { screen: 'pick', pick: { companies: [{ co: 'nike', taken: false }, { co: 'pepsico', taken: true, grp: 10 }] } };
  assert.deepEqual(L.pickSheetTaken('pepsico', view), { co: 'pepsico', grp: 10 });
  assert.equal(L.pickSheetTaken('nike', view), null);
  assert.equal(L.pickSheetTaken(null, view), null);
  assert.equal(L.pickSheetTaken('pepsico', { ...view, screen: 'team' }), null, 'own pick moved us on: not a "taken" toast');
  assert.deepEqual(L.pickSheetTaken('pepsico', { ...view, screen: 'waitpick' }), { co: 'pepsico', grp: 10 });
});

test('a vote on one ballot does not grey out the next ballot', () => {
  const voting = { id: 'b1', yes: true };
  assert.equal(L.voteBusy(voting, { id: 'b1' }), 'yes');
  assert.equal(L.voteBusy({ id: 'b1', yes: false }, { id: 'b1' }), 'no');
  assert.equal(L.voteBusy(voting, { id: 'b2' }), null, 'next ballot opens with live buttons');
  assert.equal(L.voteBusy(null, { id: 'b1' }), null);
  assert.equal(L.keepVoting(voting, { vote: { id: 'b1' } }), voting, 'same ballot still open: stay busy');
  assert.equal(L.keepVoting(voting, { vote: { id: 'b2' } }), null, 'new ballot: clear');
  assert.equal(L.keepVoting(voting, { vote: null }), null);
});

const phone = (roles, extra) => ({ screen: 'floor', phase: 'deal', me: { roles }, team: { co: 'nike' }, floor: { incoming: [] }, ...extra });

test('role card: first time shows the card, a role gained mid-deal is a toast, an open vote is never covered', () => {
  assert.equal(L.roleCardMode(phone(['ceo', 'integ'], { phase: 'join', screen: 'team' }), []), 'card');
  assert.equal(L.roleCardMode(phone(['ceo', 'integ']), ['ceo', 'integ']), 'none');
  assert.equal(L.roleCardMode(phone(['ceo']), ['ceo', 'integ']), 'none', 'losing a role shows nothing');
  assert.equal(L.roleCardMode(phone(['ceo', 'board']), ['ceo', 'integ']), 'toast', 'gaining Board mid-deal: toast');
  assert.equal(L.roleCardMode(phone(['ceo', 'board'], { screen: 'vote', vote: { id: 'b' } }), ['ceo', 'integ']), 'toast');
  assert.equal(L.roleCardMode(phone(['ceo'], { screen: 'vote', vote: { id: 'b' } }), []), 'none', 'first card waits for the vote');
  assert.equal(L.roleCardMode(phone(['ceo'], { floor: { incoming: [{ id: 'x', myVote: null }] } }), []), 'none');
  assert.equal(L.roleCardMode(phone(['ceo']), []), 'card', 'first time in the deal window, no vote open');
  assert.equal(L.roleCardMode(phone(['ceo'], { screen: 'eyes' }), []), 'none');
});

test('role card: seen roles in memory count even when storage gives nothing (blocked storage)', () => {
  const seen = L.mergeSeen(['ceo', 'integ'], []);
  assert.equal(L.roleCardMode(phone(['ceo', 'integ'], { phase: 'join', screen: 'team' }), seen), 'none');
  assert.deepEqual(L.mergeSeen(['ceo'], ['ceo', 'cfo', 7]), ['ceo', 'cfo']);
  assert.deepEqual(L.mergeSeen(null, null), []);
});

test('incoming offer line is written from the target side', () => {
  const b = (type, kind) => ({ type, kind, label: KINDS[kind].label, line: KINDS[kind].line });
  assert.equal(L.ballotLine(b('propose', 'buy')), 'BUY: ' + KINDS.buy.line);
  assert.equal(L.ballotLine(b('incoming', 'buy')), 'BUY: They would own you. They pay a premium.');
  assert.match(L.ballotLine(b('incoming', 'stake')), /^Buy a stake: They would own a slice of you\./);
  for (const k of ['merge', 'contract', 'jv']) assert.equal(L.ballotLine(b('incoming', k)), L.shortKind(k, KINDS[k].label) + ': ' + KINDS[k].line);
  for (const k of Object.keys(KINDS)) {
    for (const t of ['propose', 'incoming']) assert.equal((L.ballotLine(b(t, k)).match(/:/g) || []).length, 1, 'one colon: ' + t + ' ' + k);
  }
});

test('kind labels inside sentences drop "TEAM UP: "', () => {
  assert.equal(L.shortKind('contract', KINDS.contract.label), 'Contract');
  assert.equal(L.shortKind('jv', KINDS.jv.label), 'Joint venture');
  assert.equal(L.shortKind('buy', KINDS.buy.label), 'BUY');
  const inc = { type: 'incoming', kind: 'contract', label: KINDS.contract.label, fromName: 'Waymo', text: 'Waymo wants to sign a contract with us.' };
  assert.equal(L.proposalText(inc), 'Waymo wants to sign a contract with us.');
  assert.equal(L.proposalText({ type: 'propose', kind: 'stake', label: KINDS.stake.label, toName: 'Skims' }), 'Team vote: Buy a stake in Skims');
  const tv = (kind) => L.proposalText({ type: 'propose', kind, label: KINDS[kind].label, toName: 'Spotify' });
  assert.equal(tv('buy'), 'Team vote: BUY Spotify');
  assert.equal(tv('merge'), 'Team vote: MERGE with Spotify');
  assert.equal(tv('contract'), 'Team vote: Contract with Spotify');
  assert.equal(tv('jv'), 'Team vote: Joint venture with Spotify');
  assert.equal(L.pendingLine({ kind: 'jv', label: KINDS.jv.label }), 'You offered: Joint venture. They are voting.');
  for (const s of [L.proposalText(inc), L.pendingLine({ kind: 'jv', label: KINDS.jv.label })]) assert.doesNotMatch(s, /TEAM UP:/);
});

test('group count line does not count this phone as a teammate', () => {
  assert.equal(L.groupCountLine(1), 'You are the first one here.');
  assert.equal(L.groupCountLine(2), 'You + 1 teammate here.');
  assert.equal(L.groupCountLine(4), 'You + 3 teammates here.');
  assert.equal(L.groupCountLine(undefined), 'You are the first one here.');
});

test('phone Back steps back inside the game', () => {
  const v = { screen: 'floor', me: {} };
  assert.deepEqual(L.backStep({ propose: { step: 'ally', to: 'olipop' } }, v), { type: 'propose', to: { step: 'kind', to: 'olipop' } });
  assert.deepEqual(L.backStep({ propose: { step: 'kind', to: 'olipop' } }, v), { type: 'propose', to: { step: 'company' } });
  assert.deepEqual(L.backStep({ propose: { step: 'company' } }, v), { type: 'propose', to: null });
  assert.deepEqual(L.backStep({ pickSheet: 'nike' }, { screen: 'pick' }), { type: 'closeSheet' });
  assert.deepEqual(L.backStep({ changeGroup: true }, v), { type: 'stayGroup' });
  assert.equal(L.backStep({ propose: null }, v), null, 'plain floor: Back leaves');
  const d = (step, sent, edit) => L.backStep({ drill: { step, edit: !!edit } }, { screen: 'drill', drill: { sent: !!sent } });
  assert.deepEqual(d('final'), { type: 'drill', to: 'ally' });
  assert.deepEqual(d('acquire'), { type: 'drill', to: 'intro' });
  assert.equal(d('intro'), null);
  assert.equal(d('final', true), null, 'sent: nothing to step back');
  assert.deepEqual(d('final', true, true), { type: 'drill', to: 'ally' }, 'changing a sent pick');
});

test('phone Back never leaves the game while a vote is open or the deal window is on', () => {
  const deal = (extra) => ({ phase: 'deal', screen: 'floor', me: {}, team: { co: 'doordash' }, floor: { incoming: [] }, ...extra });
  const inc = L.backStep({}, deal({ screen: 'vote', vote: { id: 'b1', type: 'incoming' } }));
  assert.equal(inc.type, 'stay');
  assert.equal(inc.text, 'Vote first: tap Accept or Decline.');
  assert.equal(L.backStep({}, deal({ screen: 'vote', vote: { id: 'b2', type: 'propose' } })).text, 'Vote first: tap Yes or No.');
  assert.equal(L.backStep({}, deal({ floor: { incoming: [{ id: 'x', type: 'incoming', myVote: null }] } })).type, 'stay', 'unvoted incoming offer in the list');
  // a vote beats a propose step that is still under the sheet
  assert.equal(L.backStep({ propose: { step: 'kind', to: 'olipop' } }, deal({ screen: 'vote', vote: { id: 'b3', type: 'incoming' } })).type, 'stay');
  // already voted, team still voting / plain floor / deal made: still stay on the page
  assert.equal(L.backStep({}, deal({ floor: { incoming: [{ id: 'x', myVote: true }], proposal: { id: 'p' } } })).type, 'stay');
  assert.equal(L.backStep({}, deal()).type, 'stay');
  assert.equal(L.backStep({}, deal({ screen: 'deal' })).type, 'stay');
  // the offer flow still steps back one screen at a time
  assert.deepEqual(L.backStep({ propose: { step: 'kind', to: 'olipop' } }, deal()), { type: 'propose', to: { step: 'company' } });
  // outside the deal window, or with no company yet, Back is the browser's
  assert.equal(L.backStep({}, deal({ phase: 'reveal', screen: 'eyes' })), null);
  assert.equal(L.backStep({}, deal({ screen: 'pick', team: { co: null } })), null);
});

test('deal-made line credits the right side', () => {
  const log = [{ id: 1, type: 'accepted', from: 'skims', to: 'doordash' }];
  const d = { partner: 'skims', partnerName: 'Skims', partnerGrp: 2, house: false };
  assert.equal(L.dealWho(d, log, 'doordash'), 'Your team said yes to Skims.', 'we accepted their offer');
  assert.equal(L.dealWho({ ...d, partner: 'doordash', partnerName: 'DoorDash', partnerGrp: 1 }, log, 'skims'), 'Group 1 said yes.', 'they accepted ours');
  assert.equal(L.dealWho({ ...d, house: true }, [], 'doordash'), 'The Computer said yes at once.');
  assert.equal(L.dealWho(d, [], 'doordash'), 'You and Group 2 have a deal.', 'log aged out or a manual deal: neutral');
  assert.equal(L.dealWho({ ...d, offeredToUs: true }, [], 'doordash'), 'Your team said yes to Skims.', 'engine flag wins');
  assert.equal(L.dealWho({ ...d, offeredToUs: false }, log, 'doordash'), 'Group 2 said yes.');
});

test('pick screen knows when no company is free', () => {
  const v = (taken) => ({ pick: { companies: taken.map((t, i) => ({ co: 'c' + i, taken: t })) } });
  assert.equal(L.noFreeCompany(v([true, true, true])), true);
  assert.equal(L.noFreeCompany(v([true, false, true])), false);
  assert.equal(L.noFreeCompany(v([])), false, 'no list yet: not "all taken"');
  assert.equal(L.noFreeCompany(null), false);
});

test('wrap: no deals means no 0% gauge', () => {
  assert.equal(L.wrapStats({ total: 0, failed: 0, failureRate: 0, benchmark: 0.7 }), null);
  assert.equal(L.wrapStats(null), null);
  assert.deepEqual(L.wrapStats({ total: 4, failed: 3, failureRate: 0.75, benchmark: 0.7 }), { pct: 75, bm: 70, failed: 3, total: 4 });
});

test('drill final pick shows the chosen FOR and AGAINST from data.js', async () => {
  const { DRILL } = await import('../shared/data.js');
  const picks = { acquire: { pro: 1, con: 0 }, merge: { pro: 0, con: 2 }, ally: { pro: 3 } };
  assert.deepEqual(L.drillRecap(picks, DRILL.options, 'acquire'), { pro: DRILL.options.acquire.pros[1], con: DRILL.options.acquire.cons[0] });
  assert.deepEqual(L.drillRecap(picks, DRILL.options, 'merge'), { pro: DRILL.options.merge.pros[0], con: DRILL.options.merge.cons[2] });
  assert.equal(L.drillRecap(picks, DRILL.options, 'ally'), null, 'half picked');
  assert.equal(L.drillRecap({ acquire: { pro: 99, con: 0 } }, DRILL.options, 'acquire'), null, 'bad index');
});

test('joining: "Can\'t find that room" only when the server says so', () => {
  assert.equal(L.joinState({ hasView: false, exists: null, elapsed: 30000 }), 'slow', 'stalled network: spinner + slow line');
  assert.equal(L.joinState({ hasView: false, exists: true, elapsed: 12000 }), 'slow');
  assert.equal(L.joinState({ hasView: false, elapsed: 3000 }), 'wait');
  assert.equal(L.joinState({ hasView: false, exists: false, elapsed: 500 }), 'notfound');
  assert.equal(L.joinState({ hasView: false, gone: true }), 'notfound');
  assert.equal(L.joinState({ hasView: true, exists: false }), 'ready');
});

test('a socket that never opens is closed after a few seconds so the long-poll starts', () => {
  const timers = [];
  let t = 0;
  class Hang { constructor(u) { this.url = u; this.readyState = 0; } close() { this.readyState = 3; } }
  const Q = L.quickSocket(Hang, { setTimeout: (f, ms) => timers.push({ f, ms }), now: () => t });
  const closes = [];
  const a = new Q('ws://x/ws');
  a.onclose = (ev) => closes.push(ev.code);
  assert.equal(timers[0].ms, L.WS_OPEN_MS);
  t = L.WS_OPEN_MS; timers[0].f();
  assert.deepEqual(closes, [1006], 'the client hears a close');
  assert.equal(a.readyState, 3);
  const b = new Q('ws://x/ws');   // the retry right after a stall gives up sooner
  assert.equal(timers[1].ms, L.WS_OPEN_AGAIN_MS);
  b.readyState = 1;   // this one opened
  let bc = 0; b.onclose = () => bc++;
  timers[1].f();
  assert.equal(bc, 0, 'an open socket is left alone');
  assert.ok(L.WS_OPEN_MS + 500 + L.WS_OPEN_AGAIN_MS < 10000, 'poll starts well before the 10 s slow line');
  assert.equal(L.quickSocket(undefined), null, 'no WebSocket: client polls');
});

test('no em dash in the phone copy', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../play/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => /\.(js|css|html)$/.test(n))) {
    assert.equal(readFileSync(new URL(f, dir), 'utf8').includes('\u2014'), false, f);
  }
});

test('result REAL LIFE head: same line as the projector, none on a matched pick', async () => {
  const { realHead } = await import('../present/screens.js').catch(() => ({ realHead: null }));
  assert.equal(L.realHead(null, 'buy'), '');
  assert.equal(L.realHead({ kind: 'contract', matched: true }, 'contract'), '', 'matched: the phone says "You picked what really happened!"');
  assert.equal(L.realHead({ kind: null, matched: false }, 'buy'), 'They made no deal.');
  assert.equal(L.realHead({ kind: 'buy', matched: false }, 'buy'), 'Same deal, other way round.', 'Poppi buying PepsiCo');
  assert.equal(L.realHead({ kind: 'contract', matched: false }, 'jv'), 'They chose a contract.');
  assert.equal(L.realHead({ kind: 'stake', matched: false }, 'buy'), 'They chose a stake.');
  if (realHead) {
    for (const k of ['buy', 'merge', 'contract', 'stake', 'jv']) {
      for (const mine of ['buy', 'merge', 'contract', 'stake', 'jv']) {
        assert.equal(L.realHead({ kind: k, matched: false }, mine), realHead({ kind: k, matched: false }, mine), k + ' vs ' + mine);
      }
    }
  }
});

test('a greyed MERGE says the two sizes, the equals rule and what to try', () => {
  assert.deepEqual(L.mergeRefusal('Giant', 'Mid-size', true, true), ['Not equals: Giant vs Mid-size.', 'MERGE is for equals. Try BUY.']);
  assert.deepEqual(L.mergeRefusal('Startup', 'Giant', false, true), ['Not equals: Startup vs Giant.', 'MERGE is for equals. Try TEAM UP.']);
  assert.deepEqual(L.mergeRefusal('', 'Giant', false, false), ['Too different in size to merge.', 'MERGE is for equals.']);
  for (const l of L.mergeRefusal('Mid-size', 'Startup', true, true)) assert.ok(l.split(' ').length <= 8, l);
});

test('joining: a 500 or a proxy page from /info is "could not tell"; only the room\'s own 404 is "not found"', async () => {
  const { roomExists } = await import('../shared/client.js');
  const res = (status, body) => ({ status, ok: status === 200, json: async () => body, clone() { return res(status, body); } });
  const check = (r) => roomExists('ABCD', { base: 'http://x', fetch: L.strictRoomFetch(async () => r) });
  assert.equal(await check(res(500, { ok: false, reason: 'Something went wrong. Try again.' })), null, '500 from an overloaded room');
  assert.equal(L.joinState({ hasView: false, exists: await check(res(500, { ok: false })) }), 'wait');
  assert.equal(await check(res(502, null)), null, 'gateway page');
  assert.equal(await check(res(404, { ok: false, reason: 'No such room.' })), false, 'the room says it does not exist');
  assert.equal(await check(res(404, null)), null, 'a 404 that is not the room\'s own answer');
  assert.equal(await check(res(200, { ok: true })), true);
});

// ---------- round 4 (play fixer) ----------

test('Back after Back: a quick second tap on "← Back" is not eaten by the double-tap guard', () => {
  // first Back tap: finger-down at 1000 on the Back link, the step changes at 1060
  const lock = L.makeTapLock(1060, { x: 40, y: 60, t: 1000, back: true });
  assert.equal(lock.back, true);
  assert.equal(L.tapBlocked(lock, tap(40, 60, { back: true }), 1500), false, 'Back again 500 ms later goes back again');
  assert.equal(L.tapBlocked(lock, tap(42, 62), 1500), true, 'a tap there on something that is not Back is still swallowed');
  // a tap on a tile (not Back) that opens a step with Back under the finger: the ghost tap must not go back
  const tile = L.makeTapLock(1060, { x: 40, y: 60, t: 1000, back: false });
  assert.equal(tile.back, false);
  assert.equal(L.tapBlocked(tile, tap(40, 60, { back: true }), 1500), true, 'ghost tap after a non-Back tap is swallowed');
  // a server-pushed change keeps the whole-screen lock, Back or not
  assert.equal(L.makeTapLock(1060, null).back, false);
  assert.equal(L.tapBlocked(L.makeTapLock(1060, null), tap(40, 60, { back: true }), 1200), true);
});

test('vote sheet: every member of a group of 2+ is told who breaks a tie', () => {
  assert.equal(L.tieLine(true, 2), 'If it ties, your YES decides.');
  assert.equal(L.tieLine(false, 2), 'A tie goes to your CEO.');
  assert.equal(L.tieLine(false, 4), 'A tie goes to your CEO.');
  assert.equal(L.tieLine(false, 1), null, 'alone: no tie possible');
  assert.equal(L.tieLine(true, 0), null);
  for (const t of [L.tieLine(true, 2), L.tieLine(false, 2), L.TIE_TOAST]) assert.ok(!t.includes(String.fromCharCode(0x2014)));
});

test('tie toast: a NO voter whose 1 to 1 vote passed on the CEO YES is told why (real engine, group of 2)', async () => {
  const DATA = await import('../shared/data.js');
  const E = await import('../shared/engine.js');
  const T = 1000000;
  let k = 0;
  const ap = (s, msg, now) => E.reduce(s, { id: 'r4m' + ++k, ...msg }, now);
  let s = E.createGame(DATA);
  s = ap(s, { t: 'join', dev: 'ceo', grp: 7 }, T);
  s = ap(s, { t: 'join', dev: 'cfo', grp: 7 }, T);
  s = ap(s, { t: 'claim', dev: 'ceo', co: 'nike' }, T);
  s = E.setPhase(s, 'deal', T);
  s = ap(s, { t: 'propose', dev: 'ceo', to: 'skims', kind: 'buy' }, T + 1000);   // the CEO's own YES
  const sheet = E.viewFor(s, 'cfo', T + 1500).vote;
  assert.ok(sheet && sheet.type === 'propose' && sheet.total === 2, 'the teammate gets the vote sheet');
  assert.equal(L.tieLine(false, sheet.total), 'A tie goes to your CEO.');
  const mine = L.rememberVote([], sheet, false);                                    // the teammate taps No
  s = ap(s, { t: 'vote', dev: 'cfo', yes: false, ballot: sheet.id }, T + 2000);
  assert.equal(s.ballots[0].status, 'passed', 'SPEC 3: the CEO YES breaks the tie');
  const e = E.viewFor(s, 'cfo', T + 2100).log.find((x) => x.type === 'voteResult');
  assert.ok(e, 'the teammate sees the vote result in view.log');
  assert.equal(L.myVoteOn(mine, e), false, 'the phone finds its own NO for that ballot');
  assert.equal(L.tieOverruled(e, L.myVoteOn(mine, e)), true, 'so it explains the tie');
  assert.equal(L.TIE_TOAST, "Tie. Your CEO's YES decided.");
  // a YES voter, a phone that did not vote, and a clear majority get no tie toast
  assert.equal(L.tieOverruled(e, true), false);
  assert.equal(L.tieOverruled(e, undefined), false);
  assert.equal(L.tieOverruled({ type: 'voteResult', passed: true, yes: 2, no: 1 }, false), false, '2 to 1 is a majority');
  assert.equal(L.tieOverruled({ type: 'voteResult', passed: false, text: 'Group 7 votes NO (1 yes, 1 no).' }, true), false);
  assert.equal(L.tieOverruled({ type: 'voteResult', passed: true, text: 'Group 7 votes YES (2 to 2).' }, false), true, 'counts read from the text');
  assert.equal(L.myVoteOn(mine, { ballot: 'other', ballotType: 'propose', from: 'nike', to: 'skims', kind: 'buy' }), undefined, 'a ballot id, when sent, wins');
});

test('priceWhy: the phone names a price-sunk deal like the projector', async () => {
  const { TERMS } = await import('../shared/data.js');
  const P = await import('../present/logic.js');
  for (const kind of ['buy', 'merge', 'contract', 'stake', 'jv']) assert.deepEqual(L.priceWhy(kind, TERMS), P.priceCard(kind, TERMS), kind);
  assert.equal(L.priceWhy('stake', TERMS).label, 'Overpayment');
  assert.equal(L.priceWhy('jv', TERMS).text, 'Setup costs were more than the fit.');
  assert.equal(L.priceWhy('merge', TERMS).label, TERMS.integration, 'a MERGE pays no premium: its price is combining');
  assert.equal(L.priceWhy('merge', TERMS).text, 'Combining cost more than the fit.');
  // no fit: Strategic misalignment on both screens, whatever the kind (hardening round 5.3)
  for (const kind of ['buy', 'merge', 'contract', 'stake', 'jv']) {
    for (const fit of [0, -3, 5]) assert.deepEqual(L.priceWhy(kind, TERMS, fit), P.priceCard(kind, TERMS, fit), kind + ' fit ' + fit);
  }
  assert.equal(L.priceWhy('buy', TERMS, 0).label, TERMS.misalign);
  assert.equal(L.priceWhy('buy', TERMS, 0).text, 'No fit. Nothing to gain for the price.');
  assert.equal(L.priceWhy('buy', TERMS, 4).label, 'Overpayment', 'a fit above 0 keeps the kind word');
});

test('"Wrong group? Change it" shows on the team screen and the floor until the team has a deal (real engine)', async () => {
  const DATA = await import('../shared/data.js');
  const E = await import('../shared/engine.js');
  const T0 = 2000000;
  let n = 0;
  const go = (st, msg, t) => E.reduce(st, { id: 'g' + (++n), ...msg }, t);
  let s = E.createGame(DATA);
  s = go(s, { t: 'join', dev: 'p7', grp: 3 }, T0);
  s = go(s, { t: 'claim', dev: 'p7', co: 'poppi' }, T0);
  // a second phone mistaps group 3: it lands straight on the team screen, and can move
  s = go(s, { t: 'join', dev: 's9', grp: 3 }, T0);
  let v = E.viewFor(s, 's9', T0);
  assert.equal(v.screen, 'team');
  assert.equal(L.canChangeGroup(v), true, 'team screen offers the change');
  s = go(s, { t: 'join', dev: 's9', grp: 4 }, T0);
  assert.equal(E.viewFor(s, 's9', T0).me.grp, 4, 'the engine moves it');
  s = go(s, { t: 'join', dev: 's9', grp: 3 }, T0);
  // deal floor, no deal yet: still offered
  s = E.setPhase(s, 'deal', T0);
  v = E.viewFor(s, 's9', T0 + 10);
  assert.equal(v.screen, 'floor');
  assert.equal(L.canChangeGroup(v), true, 'floor without a deal offers the change');
  // a team vote is open: hidden (a move would change the count of that vote)
  const voting = go(s, { t: 'propose', dev: 'p7', to: 'nike', kind: 'contract' }, T0 + 20);
  assert.equal(L.canChangeGroup(E.viewFor(voting, 's9', T0 + 30)), false, 'hidden while my team votes');
  assert.equal(L.canChangeGroup(E.viewFor(voting, 'p7', T0 + 30)), false, 'hidden for the proposer too');
  // a solo group makes a deal with the Computer: hidden, and the engine refuses the move anyway
  let t = go(s, { t: 'join', dev: 'solo', grp: 7 }, T0);
  t = go(t, { t: 'claim', dev: 'solo', co: 'nike' }, T0);
  const house = E.viewFor(t, 'solo', T0 + 40).floor.targets.find((x) => x.status === 'house' && x.kinds.includes('contract'));
  t = go(t, { t: 'propose', dev: 'solo', to: house.co, kind: 'contract' }, T0 + 50);
  v = E.viewFor(t, 'solo', T0 + 60);
  assert.ok(v.deal, 'deal made');
  assert.equal(L.canChangeGroup(v), false, 'hidden once the team has a deal');
  const moved = go(t, { t: 'join', dev: 'solo', grp: 8 }, T0 + 70);
  assert.equal(E.viewFor(moved, 'solo', T0 + 80).me.grp, 7, 'engine keeps a player whose team has a deal');
  // outside join/deal, before a team, or with no view: hidden
  assert.equal(L.canChangeGroup({ ...E.viewFor(s, 's9', T0 + 10), phase: 'reveal' }), false);
  assert.equal(L.canChangeGroup({ phase: 'join', me: null, team: null }), false);
  assert.equal(L.canChangeGroup(null), false);
});

test('result risk cards: each risk shows the points it took, the same number the engine took off (real engine)', async () => {
  const DATA = await import('../shared/data.js');
  const E = await import('../shared/engine.js');
  const BY = Object.fromEntries(DATA.COMPANIES.map((c) => [c.id, c]));
  let hit = 0;
  for (const A of DATA.COMPANIES) {
    for (const B of DATA.COMPANIES) {
      if (A.id === B.id) continue;
      for (const kind of E.KIND_IDS) {
        const sc = E.scoreDeal(DATA, { id: 'x', a: A.id, b: B.id, kind });
        for (const r of sc.risks) {
          // the phone view (engine.js result.risks) carries the engine's penalty; without it the card falls back to data.js
          const phone = { co: r.co, term: r.term, label: r.label, text: r.text, blocks: !!r.blocks };
          const want = sc.blocked ? 0 : r.penalty;
          assert.equal(L.riskCost(phone, sc.blocked, BY), want, A.id + ' ' + kind + ' ' + B.id + ' ' + r.co);
          assert.equal(L.riskCost({ ...phone, penalty: r.penalty }, sc.blocked, BY), want, 'with the engine number');
          if (want > 0) hit++;
        }
      }
    }
  }
  assert.ok(hit > 0, 'some deals hit a priced risk');
  // Nike BUY Skims (the QA case): 10 + 8
  const nk = E.scoreDeal(DATA, { id: 'n', a: 'nike', b: 'skims', kind: 'buy' });
  if (nk.risks.length === 2) assert.deepEqual(nk.risks.map((r) => L.riskCost({ co: r.co, term: r.term }, nk.blocked, BY)), nk.risks.map((r) => r.penalty));
  assert.equal(L.riskCost(null, false, BY), 0);
  assert.equal(L.riskCost({ co: 'nike', term: 'nope' }, false, BY), 0, 'a card that is not the company risk: no number');
  assert.equal(L.riskCost({ co: 'nike', term: BY.nike.risk.term, blocks: true }, true, BY), 0, 'blocked: no per-risk cost');
});

test('"Show my intel": the intel is brought up only when it starts below the visible area', () => {
  // iPhone SE (QA): intel at 540 in a 478 px scroll area: scroll to it
  assert.equal(L.intelScroll(540, 0, 478), 532);
  // Galaxy S9+: intel at 571 in 568: scroll
  assert.equal(L.intelScroll(571, 0, 568), 563);
  // iPhone 13: one line showing (507 in 574): scroll
  assert.equal(L.intelScroll(507, 0, 574), 499);
  // Pixel 7: 190 px of intel already shows: leave the page alone
  assert.equal(L.intelScroll(560, 0, 749), null);
  // sideways phone, 300 px area, intel at 260: half the area is not intel, scroll
  assert.equal(L.intelScroll(260, 0, 300), 252);
  // already scrolled past the intel's top: bring the top back
  assert.equal(L.intelScroll(200, 400, 478), 192);
  assert.equal(L.intelScroll(4, 0, 478), null);
  assert.equal(L.intelScroll(NaN, 0, 478), null);
  assert.equal(L.intelScroll(100, 0, 0), null);
});

test('change group: the picker closes once the view shows the new group, whichever comes first (real engine)', async () => {
  const DATA = await import('../shared/data.js');
  const E = await import('../shared/engine.js');
  const T0 = 2000000;
  let n = 0;
  const go = (st, msg, t) => E.reduce(st, { id: 'c' + (++n), ...msg }, t);
  let s = E.createGame(DATA);
  s = go(s, { t: 'join', dev: 'p1', grp: 3 }, T0);
  const before = E.viewFor(s, 'p1', T0);
  assert.equal(L.groupMoveDone(5, before), false, 'still in group 3: keep the picker');
  s = go(s, { t: 'join', dev: 'p1', grp: 5 }, T0 + 10);
  const after = E.viewFor(s, 'p1', T0 + 10);
  assert.equal(L.groupMoveDone(5, after), true, 'the view says group 5: close the picker');
  assert.equal(L.groupMoveDone(null, after), false, 'no move asked');
  assert.equal(L.groupMoveDone(5, null), false);
  assert.equal(L.groupMoveDone(5, { me: null }), false);
});

// ---------- play fixer round 3 (copied in hardening round 5.3) ----------
test('roleCardMode: a role gained in the lobby after the first card is a toast, not the card again', () => {
  const v = (roles, extra) => ({ screen: 'team', phase: 'join', me: { roles }, team: { co: 'nike' }, ...extra });
  // first time: full card
  assert.equal(L.roleCardMode(v(['ceo', 'integ']), []), 'card');
  // third teammate joins: CEO gains Board, player 2 gains Integration
  assert.equal(L.roleCardMode(v(['ceo', 'board']), ['ceo', 'integ']), 'toast');
  assert.equal(L.roleCardMode(v(['cfo', 'integ']), ['cfo', 'dd', 'board']), 'toast');
  // same in the deal window and on the floor screen
  assert.equal(L.roleCardMode(v(['ceo', 'board'], { phase: 'deal', screen: 'floor' }), ['ceo']), 'toast');
  // nothing new: none
  assert.equal(L.roleCardMode(v(['ceo']), ['ceo', 'integ']), 'none');
  // a first card still waits for an open vote
  assert.equal(L.roleCardMode(v(['ceo'], { vote: { id: 1 } }), []), 'none');
});

test('Board hint never says "regulators are fine": it says "not blocked" (it does not read risk cards)', () => {
  const view = { intel: { board: roleIntel(DATA_ALL, 'waymo', 'board') } };
  for (const kind of ['buy', 'merge']) {
    const n = nudges(view, 'uber', kind);
    assert.deepEqual(n, [{ cls: 'good', text: 'Board: not blocked' }]);
  }
  const blocked = nudges({ intel: { board: roleIntel(DATA_ALL, 'uber', 'board') } }, 'doordash', 'merge');
  assert.deepEqual(blocked, [{ cls: 'bad', text: 'Board: regulators block this' }]);
  for (const co of DATA_ALL.COMPANIES) for (const other of DATA_ALL.COMPANIES) {
    if (co.id === other.id) continue;
    const v = { intel: { board: roleIntel(DATA_ALL, co.id, 'board') } };
    for (const kind of [null, 'buy', 'merge', 'contract', 'stake', 'jv']) {
      for (const x of nudges(v, other.id, kind)) assert.ok(!/fine|clear/i.test(x.text), x.text);
    }
  }
});

test('A Cultural clash card that can never hit you shows no "Risk found: Cultural clash" chip in the company list', () => {
  const culture = DATA_ALL.COMPANIES.filter((c) => c.risk && c.risk.term === 'culture');
  assert.ok(culture.length >= 1);
  for (const card of culture) {
    for (const me of DATA_ALL.COMPANIES) {
      if (me.id === card.id) continue;
      const dd = roleIntel(DATA_ALL, me.id, 'dd', { investigated: [card.id] });
      const pick = dd.picks[0];
      const [chip] = nudges({ intel: { dd } }, card.id, null);
      if (pick.triggers === null) {
        assert.equal(chip.text, 'Risk found, can’t hit you');
        for (const kind of ['buy', 'merge', 'contract', 'stake', 'jv']) {
          assert.equal(nudges({ intel: { dd } }, card.id, kind)[0].text, 'Risk found, not triggered here');
        }
      } else {
        assert.equal(chip.text, 'Risk found: ' + DATA_ALL.TERMS.culture);
      }
    }
  }
  // a startup checking Olipop (startup, culture card) gets the quiet chip; a giant gets the real warning
  const startup = DATA_ALL.COMPANIES.find((c) => c.tier === 'startup' && c.id !== culture[0].id);
  const giant = DATA_ALL.COMPANIES.find((c) => c.tier === 'giant');
  assert.equal(nudges({ intel: { dd: roleIntel(DATA_ALL, startup.id, 'dd', { investigated: [culture[0].id] }) } }, culture[0].id, null)[0].text, 'Risk found, can’t hit you');
  assert.equal(nudges({ intel: { dd: roleIntel(DATA_ALL, giant.id, 'dd', { investigated: [culture[0].id] }) } }, culture[0].id, null)[0].text, 'Risk found: ' + DATA_ALL.TERMS.culture);
});
