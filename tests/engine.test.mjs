import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as DATA from '../shared/data.js';
import {
  CONFIG, ERR, ROLES, ROLE_IDS, STEP_PHASE, createGame, reduce, handle, setPhase, tick, setConnected, setConnectedMany, nextAlarm,
  validateOffer, canMerge, isHouse, rolesFor, roleIntel, scoreDeal, summary, drillTally, viewFor, presenterView,
  botStep, botPlan, makeRng, fakeGame, fakeGameRun, demoPhoneViews, canBuy, botsBusy, riskApplies,
} from '../shared/engine.js';

const DASH = String.fromCharCode(0x2014);   // the em dash is banned from all copy
const T = 1000000;
let n = 0;
const m = (msg) => ({ id: 'm' + ++n, ...msg });
const apply = (s, msg, now = T) => reduce(s, m(msg), now);
const admin = (s, msg, now = T) => apply(s, { t: 'admin', ...msg }, now);
const dev = (g, i) => 'g' + g + 'p' + i;

// Build a game: teams = [[grp, size, companyId|null], ...]. Phase 'join' unless deal is true.
function build(teams, deal = true) {
  let s = createGame(DATA);
  for (const [grp, size, co] of teams) {
    for (let i = 1; i <= size; i++) s = apply(s, { t: 'join', dev: dev(grp, i), grp });
    if (co) s = apply(s, { t: 'claim', dev: dev(grp, 1), co });
  }
  return deal ? setPhase(s, 'deal', T) : s;
}
const propose = (s, grp, i, to, kind, now = T + 1000) => apply(s, { t: 'propose', dev: dev(grp, i), to, kind }, now);
const vote = (s, grp, i, yes, now = T + 2000) => apply(s, { t: 'vote', dev: dev(grp, i), yes }, now);
const open = (s) => s.ballots.filter((b) => b.status === 'open');
const lastOffer = (s) => s.offers[s.offers.length - 1];
const res = (s, msg, now = T + 1500) => handle(s, m(msg), now);

test('the drill reveals once, retains individual picks and locks changes before an end that preserves results', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'skims']], false);
  s = admin(s, { op: 'step', step: 7 });
  assert.equal(presenterView(s).drill.stage, 'intro');
  assert.equal(viewFor(s, 'late').drill.stage, 'intro');
  assert.equal(res(s, { t: 'admin', op: 'drillReveal' }).ok, false);
  const picks = { acquire: { pro: 0, con: 1 }, merge: { pro: 3, con: 1 }, ally: { pro: 1, con: 0 } };
  assert.equal(res(s, { t: 'drill', dev: 'late', picks, final: 'acquire' }).reason, ERR.closed);
  assert.equal(presenterView(s).drill.sent, 0);
  s = admin(JSON.parse(JSON.stringify(s)), { op: 'drillOpen' });
  assert.equal(viewFor(s, 'late').drill.stage, 'open');
  s = apply(s, { t: 'drill', dev: dev(1, 1), picks, final: 'acquire' });
  s = apply(s, { t: 'drill', dev: dev(2, 1), picks, final: 'ally' });
  assert.equal(viewFor(s, dev(1, 1)).drill.answer, undefined);
  assert.equal(viewFor(admin(s, { op: 'end' }), dev(1, 1)).screen, 'ended');
  s = admin(s, { op: 'drillReveal' });
  assert.equal(presenterView(s).drill.revealed, true);
  assert.equal(viewFor(s, dev(1, 1)).drill.final, 'acquire');
  assert.equal(viewFor(s, dev(2, 1)).drill.final, 'ally');
  assert.equal(viewFor(s, dev(2, 1)).drill.answer, 'acquire');
  assert.equal(viewFor(s, 'absent').drill.final, null);
  assert.equal(res(s, { t: 'drill', dev: dev(2, 1), picks, final: 'acquire' }).ok, false);
  s = admin(s, { op: 'step', step: 8 });
  assert.equal(viewFor(s, dev(2, 1)).drill.answer, 'acquire');
  const ended = admin(s, { op: 'end' });
  assert.equal(presenterView(ended).ended, true);
  assert.equal(viewFor(ended, dev(1, 1)).screen, 'ended');
  assert.equal(viewFor(ended, 'new-phone').screen, 'ended');
  assert.equal(viewFor(ended, dev(1, 1)).drill, null);
  assert.deepEqual(ended.drills, s.drills);
  assert.equal(admin(ended, { op: 'end' }), ended);
  assert.equal(res(ended, { t: 'admin', op: 'step', step: 0 }).ok, false);
});

test('practice bots wait for the explicit drill open and stop at release; legacy rooms resume in place', () => {
  const { state: practice } = fakeGameRun(DATA, { until: 'mirror', groups: 3 });
  const enter = s => admin(s, { op: 'step', step: 7 });
  const legacyBefore = JSON.parse(JSON.stringify(practice));
  delete legacyBefore.drillOpen;
  assert.equal(presenterView(enter(legacyBefore)).drill.stage, 'intro');
  const intro = enter(practice);
  assert.deepEqual(botStep(intro, T, () => 0), []);
  const live = admin(intro, { op: 'drillOpen' });
  assert.ok(botStep(live, T, () => 0).some(m => m.t === 'drill'));
  const legacy = JSON.parse(JSON.stringify(live));
  delete legacy.drillOpen;
  assert.equal(viewFor(legacy, 'guest').drill.stage, 'open');
  assert.equal(viewFor(enter(admin(legacy, { op: 'step', step: 6 })), 'guest').drill.stage, 'open');
  const released = admin(legacy, { op: 'drillReveal' });
  assert.equal(viewFor(JSON.parse(JSON.stringify(released)), 'guest').drill.stage, 'released');
  assert.deepEqual(botStep(released, T, () => 0), []);
});

test('two chosen groups can fill every empty group when the presenter presses Next', () => {
  const chosen = build([[1, 1, 'nike'], [2, 1, 'skims']], false);
  const next = { op: 'step', step: 2, rehearsalFill: true };
  const filled = admin(chosen, next);
  assert.equal(filled.step, 2);
  assert.equal(filled.bots.on, true);
  assert.equal(filled.bots.rehearsal, true);
  assert.equal(filled.teams[1].co, 'nike');
  assert.equal(filled.teams[2].co, 'skims');
  assert.equal(Object.values(filled.teams).filter((team) => team.co).length, CONFIG.maxGroup);
  assert.equal(new Set(Object.values(filled.teams).map((team) => team.co)).size, CONFIG.maxGroup);
  const plan = botPlan(filled);
  assert.equal(plan.length, CONFIG.maxGroup - 2);
  assert.ok(plan.every((group) => group.grp > 2 && !group.late));
  assert.equal(admin(chosen, { ...next, rehearsalFill: false }).bots.on, false);

  const unpicked = build([[1, 1, 'nike'], [2, 1, null]], false);
  const sameGroup = build([[1, 2, 'nike']], false);
  const classLobby = apply(chosen, { t: 'join', grp: 3, dev: 'third' });
  const offline = setConnected(chosen, dev(2, 1), false, T);
  for (const lobby of [unpicked, sameGroup, classLobby, offline]) {
    assert.equal(admin(lobby, next).bots.on, false);
  }

  const stopped = admin(filled, { op: 'bots', on: false });
  const back = admin(stopped, { op: 'step', step: 0 });
  assert.equal(admin(back, next).bots.on, false);
});

// ---------- joins and teams ----------

test('join: creates the team in join order, first player is the CEO', () => {
  let s = createGame(DATA);
  s = apply(s, { t: 'join', dev: 'a', grp: 3 });
  s = apply(s, { t: 'join', dev: 'b', grp: 3 });
  assert.deepEqual(s.teams[3].members, ['a', 'b']);
  assert.equal(s.players.a.grp, 3);
  assert.equal(s.events.filter((e) => e.type === 'join').length, 2);
  assert.equal(viewFor(s, 'a').me.role, 'ceo');
  assert.equal(viewFor(s, 'b').me.role, 'cfo');
});

test('join: rejects bad group, bad device, wrong phase; same group again changes nothing', () => {
  const s = createGame(DATA);
  for (const bad of [{ dev: 'a', grp: 0 }, { dev: 'a', grp: 13 }, { dev: 'a', grp: '3' }, { dev: 'a', grp: 2.5 }, { grp: 3 }, { dev: '', grp: 3 }, { dev: '__proto__', grp: 3 }, { dev: 'a b', grp: 3 }]) {
    assert.equal(reduce(s, m({ t: 'join', ...bad }), T), s, JSON.stringify(bad));
  }
  const s2 = apply(s, { t: 'join', dev: 'a', grp: 3 });
  assert.equal(apply(s2, { t: 'join', dev: 'a', grp: 3 }), s2);
  const rev = setPhase(s2, 'reveal', T);
  assert.equal(reduce(rev, m({ t: 'join', dev: 'z', grp: 4 }), T), rev);
  assert.equal(res(s, { t: 'join', dev: 'a', grp: 99 }).reason, ERR.badGroup);
});

test('join: switching group moves the player and rebuilds roles; blocked once the team has a deal', () => {
  let s = build([[1, 2, null], [2, 1, null]], false);
  s = apply(s, { t: 'join', dev: dev(1, 2), grp: 2 });
  assert.deepEqual(s.teams[1].members, [dev(1, 1)]);
  assert.deepEqual(s.teams[2].members, [dev(2, 1), dev(1, 2)]);
  let d = build([[1, 1, 'nike']]);
  d = admin(d, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  assert.equal(apply(d, { t: 'join', dev: dev(1, 1), grp: 5 }), d);
});

test('join: team and room caps', () => {
  let s = createGame(DATA);
  for (let i = 0; i < CONFIG.maxTeam; i++) s = apply(s, { t: 'join', dev: 'x' + i, grp: 1 });
  assert.equal(res(s, { t: 'join', dev: 'late', grp: 1 }).reason, ERR.teamFull);
  assert.equal(res(s, { t: 'join', dev: 'late', grp: 2 }).ok, true);
});

test('roles by join order: sizes 1 to 7, every intel kind is always covered', () => {
  assert.deepEqual(rolesFor(1, 0), ROLE_IDS);
  assert.deepEqual([rolesFor(2, 0), rolesFor(2, 1)], [['ceo', 'integ'], ['cfo', 'dd', 'board']]);
  assert.deepEqual([0, 1, 2].map((i) => rolesFor(3, i)), [['ceo', 'board'], ['cfo', 'integ'], ['dd']]);
  assert.deepEqual([0, 1, 2, 3].map((i) => rolesFor(4, i)), [['ceo', 'board'], ['cfo'], ['dd'], ['integ']]);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => rolesFor(5, i)[0]), ROLE_IDS);
  assert.deepEqual([rolesFor(6, 5), rolesFor(7, 6)], [['board'], ['board']]);
  for (let size = 1; size <= 8; size++) {
    const all = new Set();
    for (let i = 0; i < size; i++) rolesFor(size, i).forEach((r) => all.add(r));
    assert.deepEqual([...all].sort(), [...ROLE_IDS].sort(), 'size ' + size);
  }
  // the spec's two merging examples
  assert.ok(rolesFor(2, 0).includes('ceo') && rolesFor(2, 0).includes('integ'));
  assert.ok(rolesFor(2, 1).includes('cfo') && rolesFor(2, 1).includes('dd'));
  assert.ok(rolesFor(3, 0).includes('board'));
});

test('roles follow the live team: a member leaving shifts the others up', () => {
  let s = build([[1, 3, 'nike']]);
  assert.equal(viewFor(s, dev(1, 3)).me.role, 'dd');
  s = apply(s, { t: 'leave', dev: dev(1, 1) });
  assert.equal(viewFor(s, dev(1, 2)).me.role, 'ceo');
  assert.deepEqual(viewFor(s, dev(1, 3)).me.roles, ['cfo', 'cfo'].slice(0, 1).concat(rolesFor(2, 1).slice(1)));
  assert.equal(s.players[dev(1, 1)], undefined);
});

test('leave: an empty team frees its company, unless it holds a deal', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'skims']]);
  s = apply(s, { t: 'leave', dev: dev(1, 1) });
  assert.equal(s.teams[1], undefined);
  assert.equal(isHouse(s, 'nike'), true);
  let d = build([[1, 1, 'nike']]);
  d = admin(d, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  d = apply(d, { t: 'leave', dev: dev(1, 1) });
  assert.equal(d.teams[1].co, 'nike');
  assert.equal(d.deals.length, 1);
});

// ---------- claims ----------

test('claim: first pick wins for the group, taken company shows the group number', () => {
  let s = build([[1, 3, null], [2, 1, null]], false);
  s = apply(s, { t: 'claim', dev: dev(1, 2), co: 'nike' });          // any member may pick
  assert.equal(s.teams[1].co, 'nike');
  assert.equal(res(s, { t: 'claim', dev: dev(1, 1), co: 'skims' }).reason, ERR.alreadyPicked);
  assert.equal(res(s, { t: 'claim', dev: dev(2, 1), co: 'nike' }).reason, 'Group 1 has that one.');
  assert.equal(s.teams[2].co, null);
  assert.equal(res(s, { t: 'claim', dev: 'nobody', co: 'nike' }).reason, ERR.joinFirst);
  assert.equal(res(s, { t: 'claim', dev: dev(2, 1), co: 'nope' }).ok, false);
});

test('claim: first member sees the picker, the others wait; everyone is told what is taken', () => {
  let s = build([[1, 3, null], [2, 1, 'poppi']], false);
  assert.equal(viewFor(s, dev(1, 1)).screen, 'pick');
  assert.equal(viewFor(s, dev(1, 2)).screen, 'waitpick');
  const v = viewFor(s, dev(1, 1));
  assert.equal(v.pick.companies.length, DATA.COMPANIES.length);
  assert.deepEqual(v.pick.companies.find((c) => c.co === 'poppi'), { co: 'poppi', name: 'Poppi', taken: true, grp: 2 });
  s = apply(s, { t: 'claim', dev: dev(1, 2), co: 'nike' });
  assert.equal(viewFor(s, dev(1, 3)).screen, 'team');
});

test('claim: closed after the window, and a company already in a deal cannot be claimed', () => {
  let s = build([[1, 1, 'nike']]);
  s = admin(s, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  s = apply(s, { t: 'join', dev: 'late', grp: 6 });
  assert.equal(res(s, { t: 'claim', dev: 'late', co: 'skims' }).reason, 'Skims already has a deal.');
  const r = setPhase(s, 'reveal', T);
  assert.equal(reduce(r, m({ t: 'claim', dev: 'late', co: 'uber' }), T), r);
});

test('admin claim and unclaim: a company can be handed to a group with no phones', () => {
  let s = createGame(DATA);
  s = admin(s, { op: 'claim', grp: 5, co: 'uber' });
  assert.equal(s.teams[5].co, 'uber');
  assert.equal(presenterView(s).teams[0].co, 'uber');
  s = admin(s, { op: 'unclaim', co: 'uber' });
  assert.equal(isHouse(s, 'uber'), true);
  assert.equal(s.teams[5], undefined);
});

// ---------- proposals and team votes ----------

test('propose: a one-person team passes at once; a house target says yes instantly', () => {
  let s = build([[1, 1, 'nike']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  assert.equal(s.deals.length, 1);
  assert.equal(s.deals[0].house, true);
  assert.equal(lastOffer(s).status, 'accepted');
  assert.deepEqual(s.events.filter((e) => ['propose', 'voteResult', 'offer', 'accepted', 'deal'].includes(e.type)).map((e) => e.type), ['propose', 'voteResult', 'offer', 'accepted', 'deal']);
});

test('propose: needs the deal window, a company, a legal pair; one vote per team at a time', () => {
  const j = build([[1, 3, 'nike']], false);
  assert.equal(res(j, { t: 'propose', dev: dev(1, 1), to: 'skims', kind: 'buy' }).reason, ERR.closedWindow);
  let s = setPhase(j, 'deal', T);
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'nike', kind: 'buy' }).reason, ERR.sameCompany);
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'nope', kind: 'buy' }).reason, ERR.pickCompany);
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'skims', kind: 'steal' }).reason, ERR.pickKind);
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'poppi', kind: 'merge' }).reason, 'Too different in size to merge. Try BUY or TEAM UP.');   // giant vs startup
  assert.equal(res(s, { t: 'propose', dev: 'ghost', to: 'skims', kind: 'buy' }).reason, ERR.joinFirst);
  s = propose(s, 1, 2, 'skims', 'buy');
  assert.equal(open(s).length, 1);
  assert.equal(res(s, { t: 'propose', dev: dev(1, 3), to: 'uber', kind: 'buy' }).reason, ERR.votingNow);
  const noco = build([[2, 2, null]]);
  assert.equal(res(noco, { t: 'propose', dev: dev(2, 1), to: 'skims', kind: 'buy' }).reason, ERR.noCompany);
});

test('vote: the proposer counts as YES; YES from more than half of the connected members passes', () => {
  let s = build([[1, 3, 'nike']]);
  s = propose(s, 1, 2, 'skims', 'buy');                 // CFO proposes, 1 of 3
  assert.equal(open(s)[0].votes[dev(1, 2)], true);
  assert.equal(open(s).length, 1);
  s = vote(s, 1, 1, true);                               // 2 of 3
  assert.equal(open(s).length, 0);
  assert.equal(s.ballots[0].status, 'passed');
  assert.equal(s.deals.length, 1);
});

test('vote: more than half NO fails the proposal and nothing is offered', () => {
  let s = build([[1, 3, 'nike']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  s = vote(s, 1, 1, false);
  assert.equal(open(s).length, 1);                       // 1 yes, 1 no, 1 left: still open
  s = vote(s, 1, 3, false);
  assert.equal(s.ballots[0].status, 'failed');
  assert.equal(s.offers.length, 0);
  assert.equal(s.deals.length, 0);
  const again = propose(s, 1, 3, 'uber', 'contract');    // a new proposal can follow
  assert.equal(open(again).length, 1);
});

test('vote: a tie of everyone connected is broken by the CEO YES', () => {
  let s = build([[1, 2, 'nike']]);
  s = propose(s, 1, 1, 'skims', 'buy');                  // CEO proposes (yes)
  s = vote(s, 1, 2, false);                              // CFO says no: 1 to 1, CEO yes
  assert.equal(s.ballots[0].status, 'passed');
  let t = build([[2, 2, 'nike']]);
  t = propose(t, 2, 2, 'skims', 'buy');                  // CFO proposes
  t = vote(t, 2, 1, false);                              // CEO says no
  assert.equal(t.ballots[0].status, 'failed');
});

test('vote: timeout after 15 s passes only when YES beats NO', () => {
  let s = build([[1, 4, 'nike']]);
  s = propose(s, 1, 2, 'skims', 'buy', T + 1000);        // 1 yes of 4
  assert.equal(open(s).length, 1);
  assert.equal(nextAlarm(s), T + 1000 + 15000);
  assert.equal(tick(s, T + 1000 + 14999), s);
  const done = tick(s, T + 1000 + 15000);
  assert.equal(done.ballots[0].status, 'passed');
  assert.equal(done.ballots[0].result.timeout, true);
  assert.equal(done.deals.length, 1);

  let u = build([[1, 4, 'nike']]);
  u = propose(u, 1, 2, 'skims', 'buy', T + 1000);
  u = vote(u, 1, 3, false, T + 2000);                    // 1 yes, 1 no: no majority yet
  const fail = tick(u, T + 16000);
  assert.equal(fail.ballots[0].status, 'failed');        // tie and the CEO has not said yes
  assert.equal(fail.deals.length, 0);

  let w = build([[1, 4, 'nike']]);
  w = propose(w, 1, 1, 'skims', 'buy', T + 1000);        // CEO proposes: yes
  w = vote(w, 1, 3, false, T + 2000);
  assert.equal(tick(w, T + 16000).ballots[0].status, 'passed');   // tie broken by the CEO
});

test('vote: disconnected members drop out of the count', () => {
  let s = build([[1, 3, 'nike']]);
  s = propose(s, 1, 2, 'skims', 'buy');                  // 1 yes of 3
  s = setConnected(s, dev(1, 1), false, T + 1500);       // 1 of 2: not more than half
  assert.equal(open(s).length, 1);
  s = setConnected(s, dev(1, 3), false, T + 1600);       // 1 of 1
  assert.equal(open(s).length, 0);
  assert.equal(s.ballots[0].status, 'passed');
  assert.equal(viewFor(s, dev(1, 2)).me.connected, true);
  assert.equal(presenterView(s).teams[0].connected, 1);
  const back = setConnected(s, dev(1, 1), true, T + 1700);
  assert.equal(presenterView(back).teams[0].connected, 2);
  assert.equal(setConnected(back, 'ghost', false), back);
  assert.equal(setConnected(back, dev(1, 1), true), back);   // no change, same object
});

test('vote: a vote from a member who then disconnects is not counted', () => {
  let s = build([[1, 3, 'nike']]);
  s = propose(s, 1, 3, 'skims', 'buy');                  // member 3 proposes (yes)
  s = setConnected(s, dev(1, 3), false, T + 1100);       // proposer drops out: 0 of 2 yes
  s = vote(s, 1, 2, true);                               // 1 of 2 connected: no majority
  assert.equal(open(s).length, 1);
  assert.equal(tick(s, T + 1000 + 15000).ballots[0].status, 'passed');   // timeout: 1 yes > 0 no
});

test('vote: nobody connected on a timeout means the vote fails', () => {
  let s = build([[1, 2, 'nike']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  s = setConnected(s, dev(1, 2), false);                 // the proposer drops out first
  s = setConnected(s, dev(1, 1), false);                 // then everyone else
  assert.equal(open(s).length, 1);
  assert.equal(tick(s, T + 1000 + 15000).ballots[0].status, 'failed');
});

test('vote: a batch of drops is tallied once, on the final picture (the only phone left voted No)', () => {
  let s = build([[1, 5, 'nike']]);
  s = propose(s, 1, 3, 'skims', 'contract');             // join order 1..5: member 3 proposes (yes)
  s = vote(s, 1, 4, true);
  s = vote(s, 1, 5, false);                              // 2 yes, 1 no, 2 not voted: still open
  assert.equal(open(s).length, 1);
  // one sync: members 1 to 4 went quiet, only member 5 (No) is left. One at a time this passed 2 to 1.
  s = setConnectedMany(s, new Set([dev(1, 5)]), T + 3000);
  assert.equal(s.ballots[0].status, 'failed');
  assert.equal(s.offers.length, 0);
  assert.equal(s.deals.length, 0);
});

test('vote: the first phone back after a blip does not pass its own proposal; the timeout still decides', () => {
  let s = build([[1, 3, 'nike']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  s = setConnectedMany(s, new Set(), T + 1200);          // Wi-Fi blip: all three gone, the vote waits
  assert.equal(open(s).length, 1);
  s = setConnectedMany(s, new Set([dev(1, 1)]), T + 1500);   // the proposer is back first
  assert.equal(open(s).length, 1, 'a reconnect alone never decides a vote');
  s = setConnectedMany(s, new Set([dev(1, 1), dev(1, 2), dev(1, 3)]), T + 1800);
  s = vote(s, 1, 2, false, T + 2000);
  s = vote(s, 1, 3, false, T + 2100);
  assert.equal(s.ballots[0].status, 'failed', 'the teammates who came back outvote it');
  assert.equal(s.offers.length, 0);
});

test('vote: a connection change after the window closed cannot settle a vote into a deal', () => {
  let s = build([[1, 3, 'nike']]);
  s = propose(s, 1, 1, 'skims', 'contract', s.dealEndsAt - 5000);   // 1 yes of 3, 5 s before the buzzer
  const late = s.dealEndsAt + 50;
  s = setConnectedMany(s, new Set([dev(1, 1)]), late);   // 1 of 1 would pass, but the window is already over
  assert.equal(s.phase, 'reveal');
  assert.equal(s.deals.length, 0);
  assert.notEqual(s.ballots[0].status, 'passed');
});

test('vote: setConnectedMany changes nothing (same object) when every flag already matches', () => {
  const s = build([[1, 2, 'nike']]);
  assert.equal(setConnectedMany(s, new Set([dev(1, 1), dev(1, 2)]), T + 10), s);
});

test('vote: can be changed until it ends; bad ballot ids and strangers are ignored', () => {
  let s = build([[1, 4, 'nike'], [2, 1, 'poppi']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  s = vote(s, 1, 3, false);
  s = vote(s, 1, 3, true);
  assert.equal(open(s)[0].votes[dev(1, 3)], true);
  assert.equal(res(s, { t: 'vote', dev: dev(2, 1), ballot: open(s)[0].id, yes: true }).ok, false);   // other team
  assert.equal(res(s, { t: 'vote', dev: dev(1, 4), ballot: 'b999', yes: true }).reason, ERR.noVote);
  assert.equal(res(s, { t: 'vote', dev: dev(1, 4), yes: 'maybe' }).ok, false);
  assert.equal(res(s, { t: 'vote', dev: 'ghost', yes: true }).reason, ERR.joinFirst);
  const noBallot = build([[3, 2, 'uber']]);
  assert.equal(res(noBallot, { t: 'vote', dev: dev(3, 1), yes: true }).reason, ERR.noVote);
});

test('vote: a proposal whose target gets another deal meanwhile is cancelled', () => {
  let s = build([[1, 3, 'nike'], [2, 1, 'uber']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  s = propose(s, 2, 1, 'skims', 'contract', T + 1100);   // uber takes skims from the house first
  assert.equal(s.deals.length, 1);
  assert.equal(s.ballots.find((b) => b.co === 'nike').status, 'cancelled');
  assert.equal(viewFor(s, dev(1, 1)).screen, 'floor');
});

// ---------- incoming offers ----------

test('incoming: an offer to a claimed company goes to that team vote; majority accept makes the deal', () => {
  let s = build([[1, 1, 'nike'], [2, 3, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  const o = lastOffer(s);
  assert.equal(o.status, 'pending');
  assert.equal(o.toGrp, 2);
  const b = open(s)[0];
  assert.equal(b.type, 'incoming');
  assert.equal(b.grp, 2);
  const v = viewFor(s, dev(2, 2));
  assert.equal(v.screen, 'vote');
  assert.equal(v.vote.text, 'Nike wants to sign a contract with us.');
  assert.equal(viewFor(s, dev(1, 1)).screen, 'floor');
  assert.equal(viewFor(s, dev(1, 1)).floor.pendingOut.toName, 'Skims');
  s = vote(s, 2, 1, true);
  s = vote(s, 2, 3, true);
  assert.equal(s.offers[0].status, 'accepted');
  assert.equal(s.deals.length, 1);
  assert.equal(s.deals[0].house, false);
  assert.deepEqual([s.deals[0].ga, s.deals[0].gb], [1, 2]);
  assert.equal(viewFor(s, dev(2, 1)).screen, 'deal');
  assert.equal(viewFor(s, dev(2, 1)).deal.partnerName, 'Nike');
});

test('incoming: a majority of NO declines, and the offer can be tried again with another kind', () => {
  let s = build([[1, 1, 'nike'], [2, 3, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  s = vote(s, 2, 1, false);
  s = vote(s, 2, 2, false);
  assert.equal(s.offers[0].status, 'declined');
  assert.equal(s.deals.length, 0);
  assert.ok(s.events.some((e) => e.type === 'declined'));
  s = propose(s, 1, 1, 'skims', 'stake', T + 3000);
  assert.equal(lastOffer(s).status, 'pending');
});

test('incoming: silence for 15 s declines unless YES is ahead', () => {
  let s = build([[1, 1, 'nike'], [2, 3, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract', T + 1000);
  s = tick(s, T + 1000 + 15000);
  assert.equal(s.offers[0].status, 'declined');
  let u = build([[1, 1, 'nike'], [2, 4, 'skims']]);
  u = propose(u, 1, 1, 'skims', 'contract', T + 1000);
  u = vote(u, 2, 2, true, T + 2000);
  u = tick(u, T + 1000 + 15000);
  assert.equal(u.offers[0].status, 'accepted');
});

test('house: accepts the first valid offer, never proposes, a second offer to a taken house company fails', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'uber']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  s = propose(s, 2, 1, 'skims', 'contract', T + 1100);
  assert.equal(s.deals.length, 1);
  assert.equal(s.offers.length, 1);
  const z = setPhase(createGame(DATA), 'deal', T);
  assert.equal(z.deals.length, 0);
  assert.equal(presenterView(z).teams.length, 0);
  assert.equal(botStep(z, T, makeRng(1)).length, 0);
});

test('absent and late groups: three groups play, the Computer fills in; a late group joins in the window', () => {
  let s = build([[1, 2, 'nike'], [2, 2, 'poppi'], [3, 1, 'uber']]);
  s = propose(s, 3, 1, 'doordash', 'contract');          // a house partner is always there
  assert.equal(s.deals.length, 1);
  s = apply(s, { t: 'join', dev: 'late1', grp: 9 }, T + 5000);
  assert.equal(viewFor(s, 'late1').screen, 'pick');
  s = apply(s, { t: 'claim', dev: 'late1', co: 'spotify' }, T + 6000);
  s = apply(s, { t: 'propose', dev: 'late1', to: 'netflix', kind: 'contract' }, T + 7000);
  assert.equal(s.deals.length, 2);
  assert.equal(presenterView(s).counts.teams, 4);
});

test('offer replacement: a new proposal replaces the old pending offer and cancels its vote', () => {
  let s = build([[1, 1, 'nike'], [2, 3, 'skims'], [3, 3, 'spotify']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  const first = lastOffer(s);
  s = propose(s, 1, 1, 'spotify', 'stake', T + 1100);
  assert.equal(s.offers.find((o) => o.id === first.id).status, 'replaced');
  assert.equal(open(s).filter((b) => b.grp === 2).length, 0);
  assert.equal(open(s).filter((b) => b.grp === 3).length, 1);
  assert.equal(s.offers.filter((o) => o.status === 'pending').length, 1);
});

test('one deal per company: an accepted deal expires rival offers and open votes', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'uber'], [3, 3, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  s = propose(s, 2, 1, 'skims', 'contract', T + 1100);
  assert.equal(open(s).length, 2);
  s = vote(s, 3, 1, true, T + 2000);
  s = vote(s, 3, 2, true, T + 2100);                     // first ballot (nike) passes
  assert.equal(s.deals.length, 1);
  assert.equal(s.deals[0].a, 'nike');
  assert.equal(open(s).length, 0);                       // uber's offer expired with its vote
  assert.equal(s.offers.find((o) => o.from === 'uber').status, 'expired');
  assert.equal(res(s, { t: 'propose', dev: dev(2, 1), to: 'netflix', kind: 'buy' }).ok, true);   // uber is free to go on
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'netflix', kind: 'buy' }).reason, ERR.haveDeal);
});

test('window end: pending offers and votes expire, phase moves to reveal, late messages are ignored', () => {
  let s = build([[1, 3, 'nike'], [2, 3, 'skims']]);
  const end = s.dealEndsAt;
  s = propose(s, 1, 1, 'skims', 'contract', end - 5000); // 1 of 3: still being voted when the window closes
  assert.equal(tick(s, end - 1).phase, 'deal');
  let r = tick(s, end);
  assert.equal(r.phase, 'reveal');
  assert.equal(open(r).length, 0);
  assert.equal(r.ballots[0].status, 'cancelled');
  assert.equal(r.offers.length, 0);
  // an offer that is waiting on the other team's vote expires with the window
  let w = build([[1, 1, 'nike'], [2, 3, 'skims']]);
  w = propose(w, 1, 1, 'skims', 'contract', end - 5000);
  assert.equal(w.offers[0].status, 'pending');
  w = tick(w, end);
  assert.equal(w.offers[0].status, 'expired');
  assert.equal(open(w).length, 0);
  assert.ok(w.events.some((e) => e.type === 'expired'));
  assert.equal(reduce(r, m({ t: 'propose', dev: dev(2, 1), to: 'uber', kind: 'buy' }), end + 1), r);
  // a vote timeout that falls inside the window still counts before the window closes
  let q = build([[1, 4, 'nike'], [2, 1, 'uber']]);
  const late = q.dealEndsAt - 5000;
  q = propose(q, 1, 2, 'skims', 'buy', late);
  const after = tick(q, q.dealEndsAt + 1);
  assert.equal(after.phase, 'reveal');
  assert.equal(after.deals.length, 0);                   // the window closed first (vote needed 15 s, 5 s left)
});

test('vote timeout and window end resolve in time order', () => {
  let q = build([[1, 4, 'nike']]);
  q = propose(q, 1, 2, 'skims', 'buy', q.dealEndsAt - 20000);   // would time out 5 s before the window ends
  const after = tick(q, q.dealEndsAt + 1);
  assert.equal(after.deals.length, 1);
  assert.equal(after.phase, 'reveal');
});

// ---------- investigations ----------

test('investigate: only Due Diligence, two checks, repeats are free, never your own company', () => {
  let s = build([[1, 3, 'nike']]);
  const dd = dev(1, 3);
  assert.equal(res(s, { t: 'investigate', dev: dev(1, 1), co: 'poppi' }).reason, ERR.notDD);
  s = apply(s, { t: 'investigate', dev: dd, co: 'poppi' });
  assert.equal(apply(s, { t: 'investigate', dev: dd, co: 'poppi' }), s);   // same one again: no cost, no change
  assert.equal(res(s, { t: 'investigate', dev: dd, co: 'nike' }).reason, ERR.ownCompany);
  s = apply(s, { t: 'investigate', dev: dd, co: 'uber' });
  assert.equal(res(s, { t: 'investigate', dev: dd, co: 'celsius' }).reason, ERR.noChecks);
  const dv = viewFor(s, dd).intel.dd;
  assert.equal(dv.used, 2);
  assert.equal(dv.left, 0);
  assert.deepEqual(dv.picks.map((p) => p.co), ['poppi', 'uber']);
  assert.equal(dv.picks[0].label, DATA.TERMS.diligence);
  assert.deepEqual(dv.picks[0].triggers.map((t) => t.kind), DATA.COMPANIES.find((c) => c.id === 'poppi').risk.triggers);
  assert.equal(s.events.filter((e) => e.type === 'investigate').length, 2);
});

test('investigate: only in the deal window; a one-person team can check; teammates do not see the result', () => {
  const j = build([[1, 1, 'nike']], false);
  assert.equal(res(j, { t: 'investigate', dev: dev(1, 1), co: 'poppi' }).reason, ERR.closedWindow);
  let s = setPhase(j, 'deal', T);
  s = apply(s, { t: 'investigate', dev: dev(1, 1), co: 'poppi' });
  assert.equal(viewFor(s, dev(1, 1)).intel.dd.picks.length, 1);
  let t = build([[2, 5, 'nike']]);
  t = apply(t, { t: 'investigate', dev: dev(2, 3), co: 'poppi' });
  assert.equal(viewFor(t, dev(2, 3)).intel.dd.picks.length, 1);
  assert.equal(viewFor(t, dev(2, 1)).intel.dd, undefined);
  assert.equal(JSON.stringify(viewFor(t, dev(2, 1))).includes('class action'), false);
});

// ---------- role intel (from data.js only) ----------

test('roleIntel: CEO needs and offers match data.js', () => {
  const i = roleIntel(DATA, 'poppi', 'ceo');
  assert.deepEqual(i.needs.map((x) => x.tag), ['distribution', 'cash']);
  assert.deepEqual(i.offers.map((x) => x.label), ['Young fan base', 'New products / tech', 'Famous brand']);
  assert.equal(i.tieBreak, true);
});

test('roleIntel: CFO price tags per kind for every other company, with too-expensive flags', () => {
  const i = roleIntel(DATA, 'nike', 'cfo');
  assert.equal(i.rows.length, DATA.COMPANIES.length - 1);
  assert.ok(!i.rows.some((r) => r.co === 'nike'));
  const sk = i.rows.find((r) => r.co === 'skims');
  const buy = sk.options.find((o) => o.kind === 'buy');
  assert.equal(buy.cost, CONFIG.cost.buy);
  assert.equal(buy.payoff, Math.round(sk.fit * CONFIG.share.buy));
  // Nike carries Overpayment (BUY, buyer side): its own penalty counts on a BUY, never on the other kinds
  const nike = DATA.COMPANIES.find((c) => c.id === 'nike');
  assert.equal(nike.risk.term, 'overpay');
  assert.equal(buy.tooExpensive, buy.cost + nike.risk.penalty > buy.payoff);
  for (const o of sk.options.filter((x) => x.kind !== 'buy')) assert.equal(o.tooExpensive, o.cost > o.payoff, o.kind);
  assert.equal(sk.options.find((o) => o.kind === 'merge').allowed, false);   // giant vs mid: two tiers apart
  assert.ok(i.rows.some((r) => r.options.some((o) => o.tooExpensive)));
  assert.ok(i.rows.some((r) => r.options.some((o) => !o.tooExpensive)));
});

test('roleIntel: Integration fit stars from tags and audience', () => {
  const i = roleIntel(DATA, 'pepsico', 'integ');
  const poppi = i.rows.find((r) => r.co === 'poppi');
  assert.equal(poppi.fit, 40);
  assert.equal(poppi.stars, 5);
  assert.deepEqual(poppi.theyOffer.map((t) => t.tag), ['fans', 'innovation']);
  assert.deepEqual(poppi.iOffer.map((t) => t.tag), ['distribution', 'cash']);
  const cc = i.rows.find((r) => r.co === 'coca-cola');
  assert.equal(cc.audience, true);
  for (const r of i.rows) assert.ok(r.stars >= 1 && r.stars <= 5);
  assert.ok(new Set(i.rows.map((r) => r.stars)).size >= 3);
});

test('roleIntel: Board regulator watch lists exactly the giant-giant same-industry pairs', () => {
  const b = roleIntel(DATA, 'pepsico', 'board');
  assert.deepEqual(b.pairs.map((p) => [p.a, p.b].sort().join('+')).sort(), ['coca-cola+pepsico', 'doordash+uber']);
  assert.deepEqual(b.mine, ['coca-cola']);
  assert.deepEqual(roleIntel(DATA, 'nike', 'board').mine, []);
  assert.equal(roleIntel(DATA, 'nope', 'ceo'), null);
  assert.equal(roleIntel(DATA, 'nike', 'janitor'), null);
});

test('viewFor: each phone only carries its own roles intel', () => {
  const s = build([[1, 5, 'nike']]);
  ROLE_IDS.forEach((r, i) => {
    const v = viewFor(s, dev(1, i + 1));
    assert.deepEqual(Object.keys(v.intel), [r]);
  });
  const solo = viewFor(build([[2, 1, 'nike']]), dev(2, 1));
  assert.deepEqual(Object.keys(solo.intel), ROLE_IDS);
  assert.equal(solo.me.solo, true);
});

// ---------- v1 rules ----------

test('merge tier rule and validateOffer', () => {
  assert.equal(canMerge('startup', 'mid'), true);
  assert.equal(canMerge('startup', 'large'), false);
  assert.equal(canMerge('giant', 'large'), true);
  assert.equal(canMerge({ tier: 'giant' }, { tier: 'startup' }), false);
  assert.equal(canMerge('giant', 'nope'), false);
  const s = build([[1, 1, 'nike']]);
  assert.equal(validateOffer(s, 'nike', 'poppi', 'merge').ok, false);
  assert.equal(validateOffer(s, 'nike', 'poppi', 'buy').ok, true);
  assert.equal(validateOffer(createGame(DATA), 'nike', 'poppi', 'buy').ok, false);   // window not open
});

test('regulator: giants in the same industry are blocked on buy and merge only, and count as failed', () => {
  assert.equal(scoreDeal(DATA, { a: 'pepsico', b: 'coca-cola', kind: 'buy' }).blocked, true);
  assert.equal(scoreDeal(DATA, { a: 'pepsico', b: 'coca-cola', kind: 'merge' }).blocked, true);
  assert.equal(scoreDeal(DATA, { a: 'pepsico', b: 'coca-cola', kind: 'contract' }).blocked, false);
  assert.equal(scoreDeal(DATA, { a: 'netflix', b: 'spotify', kind: 'buy' }).blocked, false);
  assert.equal(scoreDeal(DATA, { a: 'uber', b: 'doordash', kind: 'merge' }).blocked, true);
  let s = build([[1, 1, 'pepsico'], [2, 1, 'coca-cola']]);
  s = propose(s, 1, 1, 'coca-cola', 'merge');
  s = vote(s, 2, 1, true);
  assert.equal(s.deals.length, 1);
  assert.ok(s.events.some((e) => e.type === 'blocked'));
  const sc = scoreDeal(DATA, s.deals[0]);
  assert.equal(sc.outcome, 'failed');
  assert.equal(sc.value, CONFIG.blockedValue);
});

test('scoring: fit, share, cost, risks and value follow the formula; outcomes; real pairs', () => {
  const sc = scoreDeal(DATA, { a: 'pepsico', b: 'poppi', kind: 'buy' });
  assert.equal(sc.fit, 40);
  assert.equal(sc.value, Math.round(40 * CONFIG.share.buy - CONFIG.cost.buy - 8 - 10));
  assert.deepEqual(sc.risks.map((r) => r.co).sort(), ['pepsico', 'poppi']);
  assert.equal(sc.real.matched, true);
  assert.equal(scoreDeal(DATA, { a: 'poppi', b: 'pepsico', kind: 'contract' }).real.matched, false);
  assert.equal(scoreDeal(DATA, { a: 'nike', b: 'skims', kind: 'contract' }).real.kind, 'contract');
  assert.equal(scoreDeal(DATA, { a: 'nike', b: 'poppi', kind: 'contract' }).real, null);
  const risk = scoreDeal(DATA, { a: 'waymo', b: 'dutch-bros', kind: 'buy' });
  assert.equal(risk.risks.some((r) => r.co === 'waymo'), false);   // waymo's risk only triggers on contract and stake
  assert.equal(scoreDeal(DATA, { a: 'waymo', b: 'dutch-bros', kind: 'contract' }).risks.some((r) => r.co === 'waymo'), true);
  const outcomes = new Set();
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) if (a !== b) for (const k of ['buy', 'merge', 'contract', 'stake', 'jv']) outcomes.add(scoreDeal(DATA, { a: a.id, b: b.id, kind: k }).outcome);
  assert.deepEqual([...outcomes].sort(), ['failed', 'meh', 'success']);
});

test('summary: failure rate and solo companies', () => {
  let s = build([[1, 1, 'nike']]);
  s = admin(s, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  s = admin(s, { op: 'deal', from: 'pepsico', to: 'coca-cola', kind: 'buy' });
  const sum = summary(DATA, s);
  assert.equal(sum.total, 2);
  assert.equal(sum.failed, 1);
  assert.equal(sum.failureRate, 0.5);
  assert.equal(sum.solo.includes('nike'), false);
  assert.equal(sum.solo.includes('uber'), true);
});

// ---------- phases, clock, alarms ----------

test('setPhase: entering deal sets the timer, bad phase ignored, step stays in sync', () => {
  const s = createGame(DATA);
  assert.equal(setPhase(s, 'nope', T), s);
  assert.equal(setPhase(s, 'join', T), s);
  const d = setPhase(s, 'deal', T);
  assert.equal(d.dealEndsAt, T + CONFIG.dealSeconds * 1000);
  assert.equal(d.step, 3);
  assert.equal(setPhase(d, 'reveal', T + 1).dealEndsAt, null);
  assert.deepEqual(STEP_PHASE, ['join', 'join', 'join', 'deal', 'reveal', 'mirror', 'mirror', 'drill', 'wrap']);
});

test('admin: step moves phone phase with the projector step; reveal and reset work', () => {
  let s = createGame(DATA);
  s = admin(s, { op: 'step', step: 3 });
  assert.equal(s.phase, 'deal');
  s = admin(s, { op: 'step', step: 6 });
  assert.equal(s.phase, 'mirror');
  assert.equal(s.step, 6);
  s = admin(s, { op: 'step', step: 5 });
  assert.equal(s.step, 5);
  assert.equal(s.phase, 'mirror');
  assert.equal(admin(s, { op: 'step', step: 9 }), s);
  assert.equal(admin(s, { op: 'step', step: -1 }), s);
  const before = s.seq;
  const r = admin(build([[1, 1, 'nike']]), { op: 'reset' });
  assert.equal(r.phase, 'join');
  assert.equal(Object.keys(r.players).length, 0);
  assert.equal(r.gen, 2);
  assert.ok(r.seq > 0 && before >= 0);
});

test('admin: pause, resume and +/- 30 s control the window', () => {
  let s = build([[1, 1, 'nike']]);
  const end = s.dealEndsAt;
  s = admin(s, { op: 'addTime', seconds: 30 }, T + 1000);
  assert.equal(s.dealEndsAt, end + 30000);
  s = admin(s, { op: 'addTime', seconds: -30 }, T + 1000);
  assert.equal(s.dealEndsAt, end);
  s = admin(s, { op: 'pause' }, T + 10000);
  assert.equal(s.paused, true);
  assert.equal(s.pausedLeft, end - (T + 10000));
  assert.equal(nextAlarm(s), null);
  assert.equal(tick(s, end + 99999), s);                // paused clock never ends the window
  assert.equal(viewFor(s, dev(1, 1)).timer.paused, true);
  s = admin(s, { op: 'addTime', seconds: 30 }, T + 20000);
  assert.equal(s.pausedLeft, end - (T + 10000) + 30000);
  s = admin(s, { op: 'resume' }, T + 50000);
  assert.equal(s.paused, false);
  assert.equal(s.dealEndsAt, T + 50000 + end - (T + 10000) + 30000);
  assert.equal(admin(s, { op: 'resume' }, T + 51000), s);
  assert.equal(admin(createGame(DATA), { op: 'addTime', seconds: 30 }).phase, 'join');
});

test('admin: manual deal entry follows the pair rules and can be undone', () => {
  let s = createGame(DATA);
  s = admin(s, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  assert.equal(s.deals.length, 1);
  assert.equal(admin(s, { op: 'deal', from: 'nike', to: 'uber', kind: 'buy' }), s);
  assert.equal(admin(s, { op: 'deal', from: 'uber', to: 'poppi', kind: 'merge' }), s);
  s = admin(s, { op: 'cancelDeal', deal: s.deals[0].id });
  assert.equal(s.deals.length, 0);
  assert.equal(res(s, { t: 'admin', op: 'cancelDeal', deal: 'd99' }).reason, ERR.noDeal);
});

test('nextAlarm: vote timeout, window end, bots, or null', () => {
  const j = createGame(DATA);
  assert.equal(nextAlarm(j), null);
  let s = build([[1, 3, 'nike']]);
  assert.equal(nextAlarm(s), s.dealEndsAt);
  s = propose(s, 1, 2, 'skims', 'buy', T + 1000);
  assert.equal(nextAlarm(s), T + 16000);
  s = admin(s, { op: 'bots', on: true, groups: 3 }, T + 2000);
  assert.equal(nextAlarm(s), T + 2500);
  s = admin(s, { op: 'bots', on: false }, T + 2100);
  assert.equal(nextAlarm(s), T + 16000);
  assert.equal(nextAlarm(setPhase(s, 'wrap', T + 3000)), null);
});

// ---------- views ----------

test('viewFor: the screen follows the phase and the player', () => {
  let s = build([[1, 2, 'nike'], [2, 1, 'skims']], false);
  assert.equal(viewFor(s, 'stranger').screen, 'group');
  assert.equal(viewFor(s, dev(1, 1)).screen, 'team');
  s = setPhase(s, 'deal', T);
  assert.equal(viewFor(s, dev(1, 1)).screen, 'floor');
  assert.equal(viewFor(s, dev(1, 1)).floor.canPropose, true);
  assert.equal(viewFor(s, dev(1, 1)).floor.targets.find((t) => t.co === 'skims').status, 'team');
  assert.equal(viewFor(s, dev(1, 1)).floor.targets.find((t) => t.co === 'uber').status, 'house');
  assert.equal(viewFor(s, dev(1, 1)).floor.targets.find((t) => t.co === 'nike').status, 'mine');
  const tk = viewFor(s, dev(1, 1)).floor.targets.find((t) => t.co === 'poppi');
  assert.deepEqual(tk.kinds, ['buy', 'contract', 'stake', 'jv']);      // no merge: giant vs startup
  s = admin(s, { op: 'deal', from: 'uber', to: 'poppi', kind: 'contract' });
  s = setPhase(s, 'reveal', T + 1);
  assert.equal(viewFor(s, dev(1, 1)).screen, 'eyes');
  assert.equal(viewFor(s, 'stranger').screen, 'eyes');
  s = setPhase(s, 'drill', T + 2);
  assert.equal(viewFor(s, 'stranger').screen, 'drill');
  s = setPhase(s, 'wrap', T + 3);
  assert.equal(viewFor(s, dev(1, 1)).screen, 'wrap');
  assert.equal(viewFor(s, dev(1, 1)).wrap.benchmark, 0.7);
});

test('viewFor: votes and offers are private to the teams involved', () => {
  let s = build([[1, 3, 'nike'], [2, 3, 'skims'], [3, 1, 'uber']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  assert.equal(viewFor(s, dev(1, 1)).vote.text, 'Your CFO wants to BUY Skims.');
  assert.equal(viewFor(s, dev(1, 2)).vote, null);               // proposer already voted
  assert.equal(viewFor(s, dev(1, 2)).floor.proposal.mine, true);
  assert.equal(viewFor(s, dev(3, 1)).vote, null);
  assert.equal(viewFor(s, dev(3, 1)).floor.proposal, null);
  assert.equal(viewFor(s, dev(2, 1)).vote, null);               // skims hears nothing until it passes
  s = vote(s, 1, 1, true);
  assert.equal(viewFor(s, dev(2, 1)).vote.type, 'incoming');
  assert.equal(viewFor(s, dev(3, 1)).vote, null);
  const t = JSON.stringify(viewFor(s, dev(3, 1)));
  assert.equal(t.includes('Skims'), true);                      // only as a plain company in the target list
  assert.equal(viewFor(s, dev(3, 1)).floor.incoming.length, 0);
});

test('viewFor: each risk in a result carries the penalty the score used (the phone shows it as -N)', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'skims']]);
  s = admin(s, { op: 'deal', from: 'nike', to: 'skims', kind: 'buy' });
  s = setPhase(s, 'reveal', T + 5);
  s = admin(s, { op: 'reveal', deal: s.deals[0].id });
  const r = viewFor(s, dev(1, 1)).result;
  const sc = scoreDeal(DATA, s.deals[0]);
  assert.ok(r.risks.length > 0);
  assert.deepEqual(r.risks.map((x) => x.penalty), sc.risks.map((x) => x.penalty));
  assert.ok(r.risks.every((x) => typeof x.penalty === 'number' && x.penalty > 0));
});

test('viewFor: results stay hidden until that deal is revealed, then show outcome, risks and real life', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'dutch-bros']]);
  s = admin(s, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  s = setPhase(s, 'reveal', T + 5);
  assert.equal(viewFor(s, dev(1, 1)).result, null);
  assert.equal(viewFor(s, dev(1, 1)).screen, 'eyes');
  assert.equal(viewFor(s, dev(2, 1)).result, null);             // no-deal teams wait for all reveals
  s = admin(s, { op: 'reveal', deal: s.deals[0].id });
  const v = viewFor(s, dev(1, 1));
  assert.equal(v.screen, 'result');
  assert.equal(v.result.kind, 'deal');
  assert.equal(v.result.partnerName, 'Skims');
  assert.equal(v.result.real.matched, true);
  assert.equal(viewFor(s, dev(2, 1)).result.kind, 'solo');
  assert.equal(viewFor(s, dev(2, 1)).result.text, DATA.SOLO_FACTS['dutch-bros']);
  const m2 = setPhase(createGame(DATA), 'mirror', T);
  assert.equal(viewFor(m2, 'x').screen, 'eyes');
});

test('presenterView: teams, members, tallies, deals with scores, events, drill, summary', () => {
  let s = build([[1, 3, 'nike'], [2, 2, 'skims']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  const p = presenterView(s, 12345);
  assert.equal(p.now, 12345);
  assert.equal(p.phase, 'deal');
  assert.equal(p.teams.length, 2);
  assert.deepEqual(p.teams[0].members.map((x) => x.role), ['ceo', 'cfo', 'dd']);
  assert.equal(p.teams[0].voting, p.ballots[0].id);
  assert.deepEqual([p.ballots[0].yes, p.ballots[0].no, p.ballots[0].total], [1, 0, 3]);
  assert.equal(p.companies.length, DATA.COMPANIES.length);
  assert.equal(p.companies.find((c) => c.co === 'nike').grp, 1);
  assert.equal(p.companies.find((c) => c.co === 'uber').house, true);
  assert.equal(p.timer.seconds, CONFIG.dealSeconds);
  s = admin(s, { op: 'deal', from: 'uber', to: 'doordash', kind: 'merge' });
  const q = presenterView(s);
  assert.equal(q.deals[0].score.blocked, true);
  assert.equal(q.deals[0].revealed, false);
  assert.ok(q.events.length >= 4);
  assert.equal(q.drill.count, 0);
  assert.equal(q.summary.benchmark, 0.7);
  JSON.parse(JSON.stringify(q));
  assert.equal(JSON.stringify(presenterView(s)).includes('g1p1'), false);   // no device ids on the projector
});

// ---------- events ----------

test('events: ordered ids, bounded length, plain words', () => {
  let s = createGame(DATA);
  for (let i = 0; i < 260; i++) s = apply(s, { t: 'join', dev: 'e' + (i % 100), grp: (i % 12) + 1 });
  assert.ok(s.events.length <= CONFIG.maxEvents);
  const ids = s.events.map((e) => e.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.equal(new Set(ids).size, ids.length);
  const g = build([[1, 1, 'nike']]);
  const types = new Set(propose(g, 1, 1, 'skims', 'contract').events.map((e) => e.type));
  for (const t of ['join', 'claim', 'phase', 'propose', 'voteResult', 'offer', 'accepted', 'deal']) assert.ok(types.has(t), t);
  for (const e of propose(g, 1, 1, 'skims', 'contract').events) assert.equal(typeof e.text, 'string');
});

test('events: vote, investigate, expired and clock events are recorded', () => {
  let s = build([[1, 3, 'nike'], [2, 1, 'skims']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  s = vote(s, 1, 1, true);
  s = apply(s, { t: 'investigate', dev: dev(1, 3), co: 'poppi' });
  s = admin(s, { op: 'addTime', seconds: 30 });
  s = tick(s, s.dealEndsAt);
  const types = new Set(s.events.map((e) => e.type));
  for (const t of ['vote', 'investigate', 'clock', 'phase']) assert.ok(types.has(t), t);
});

// ---------- drill ----------

test('drill: validates picks, any phone can send (even a late arrival), resend overwrites, tallies', () => {
  const picks = { acquire: { pro: 0, con: 1 }, merge: { pro: 2, con: 3 }, ally: { pro: 1, con: 0 } };
  let s = admin(setPhase(createGame(DATA), 'drill', T), { op: 'drillOpen' });
  s = apply(s, { t: 'drill', dev: 'late', picks, final: 'merge' });
  s = apply(s, { t: 'drill', dev: 'late', picks, final: 'ally' });
  s = apply(s, { t: 'drill', dev: 'other', picks, final: 'ally' });
  const t = drillTally(s);
  assert.equal(t.count, 2);
  assert.deepEqual(t.finals, { acquire: 0, merge: 0, ally: 2 });
  assert.deepEqual(t.acquire.pros, [2, 0, 0, 0]);
  assert.deepEqual(t.merge.cons, [0, 0, 0, 2]);
  assert.equal(viewFor(s, 'late').drill.sent, true);
  assert.equal(viewFor(s, 'late').drill.final, 'ally');
  assert.equal(viewFor(s, 'nobody').drill.sent, false);
  for (const bad of [
    { dev: 'z', picks: { ...picks, merge: { pro: 4, con: 0 } }, final: 'merge' },
    { dev: 'z', picks: { acquire: picks.acquire }, final: 'merge' },
    { dev: 'z', picks, final: 'nope' },
    { dev: 'z', picks: null, final: 'merge' },
    { dev: 'z', picks: { ...picks, ally: { pro: 1.5, con: 0 } }, final: 'ally' },
  ]) assert.equal(reduce(s, m({ t: 'drill', ...bad }), T), s);
  assert.equal(res(s, { t: 'drill', dev: 'z', picks, final: 'nope' }).reason, ERR.badDrill);
  // bots count only while no real students have answered (SPEC section 8); one real phone alone is a rehearsal
  // (round 3: the facilitator's own phone must not wipe the bots off the board, so the drill cue can be practiced)
  let sb = admin(setPhase(createGame(DATA), 'drill', T), { op: 'drillOpen' });
  sb = apply(sb, { t: 'drill', dev: 'bot-12-1', picks, final: 'merge' });
  assert.equal(drillTally(sb).count, 1);
  sb = apply(sb, { t: 'drill', dev: 'real1', picks, final: 'ally' });
  assert.equal(drillTally(sb).count, 2);
  assert.equal(presenterView(sb, T).drill.sent, 2);
  sb = apply(sb, { t: 'drill', dev: 'real2', picks, final: 'ally' });
  assert.equal(drillTally(sb).count, 2);
  assert.deepEqual(drillTally(sb).finals, { acquire: 0, merge: 0, ally: 2 });
  assert.equal(presenterView(sb, T).drill.sent, 2);
  assert.equal(presenterView(s).drill.sent, 2);
});

// ---------- robustness ----------

test('duplicate message ids are ignored and report ok', () => {
  let s = build([[1, 1, 'nike']]);
  const msg = { t: 'propose', id: 'dup1', dev: dev(1, 1), to: 'skims', kind: 'contract' };
  s = reduce(s, msg, T + 1000);
  const again = handle(s, msg, T + 1100);
  assert.equal(again.state, s);
  assert.equal(again.ok, true);
  assert.equal(s.deals.length, 1);
});

test('garbage input never throws and changes nothing', () => {
  const s = build([[1, 3, 'nike']]);
  for (const bad of [null, undefined, 5, 'x', [], {}, { t: 5 }, { t: 'nope' }, { t: 'join' }, { t: 'propose', dev: dev(1, 1) },
    { t: 'vote', dev: dev(1, 1), yes: {} }, { t: 'admin' }, { t: 'admin', op: 'zzz' }, { t: 'admin', op: 'phase', phase: 'x' },
    { t: 'investigate', dev: dev(1, 3), co: {} }, { t: 'drill', dev: 'a', picks: 'x', final: 1 }, { t: 'claim', dev: dev(1, 1), co: ['nike'] },
    { t: 'propose', dev: dev(1, 1), to: {}, kind: [] }, { id: {}, t: 'join', dev: 'q', grp: 1 }]) {
    let out;
    assert.doesNotThrow(() => { out = reduce(s, bad, T + 1000); }, JSON.stringify(bad));
    assert.equal(out, s, JSON.stringify(bad));
  }
  assert.equal(handle(s, null, T).ok, false);
  assert.equal(handle(s, null, T).reason, ERR.bad);
  assert.doesNotThrow(() => tick(s, NaN));
  assert.doesNotThrow(() => viewFor(s, undefined));
  assert.doesNotThrow(() => viewFor(s, '__proto__'));
});

test('reduce is pure: the input state is never mutated', () => {
  let s = build([[1, 3, 'nike'], [2, 2, 'skims']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  const snap = JSON.stringify(s);
  const steps = [
    { t: 'vote', dev: dev(1, 1), yes: true }, { t: 'join', dev: 'new', grp: 5 }, { t: 'investigate', dev: dev(1, 3), co: 'poppi' },
    { t: 'admin', op: 'deal', from: 'uber', to: 'poppi', kind: 'buy' }, { t: 'admin', op: 'bots', on: true }, { t: 'leave', dev: dev(2, 1) },
  ];
  for (const msg of steps) reduce(s, m(msg), T + 3000);
  tick(s, T + 999999);
  setConnected(s, dev(1, 1), false);
  setPhase(s, 'reveal', T + 5000);
  assert.equal(JSON.stringify(s), snap);
});

test('serialization round trip: JSON state keeps playing exactly the same', () => {
  let s = build([[1, 3, 'nike'], [2, 3, 'skims'], [3, 1, 'uber']]);
  s = propose(s, 1, 2, 'skims', 'buy');
  s = apply(s, { t: 'investigate', dev: dev(1, 3), co: 'poppi' });
  s = admin(s, { op: 'pause' }, T + 2000);
  const text = JSON.stringify(s);
  assert.equal(text.includes('"COMPANIES"'), false);            // the data is not persisted
  assert.ok(text.length < 20000, 'state is small: ' + text.length);
  const back = JSON.parse(text);
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(text));
  const script = [
    { t: 'admin', op: 'resume' }, { t: 'vote', dev: dev(1, 1), yes: true }, { t: 'vote', dev: dev(2, 1), yes: true },
    { t: 'vote', dev: dev(2, 2), yes: true }, { t: 'propose', dev: dev(3, 1), to: 'doordash', kind: 'contract' },
  ];
  let a = s;
  let b = back;
  let at = T + 3000;
  for (const msg of script) { a = reduce(a, { ...msg, id: undefined }, at); b = reduce(b, { ...msg, id: undefined }, at); at += 100; }
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.deals.length, 2);
  assert.equal(JSON.stringify(viewFor(a, dev(1, 1), 5)), JSON.stringify(viewFor(b, dev(1, 1), 5)));
  assert.equal(JSON.stringify(presenterView(a)), JSON.stringify(presenterView(b)));
  assert.equal(nextAlarm(back), nextAlarm(s));
});

test('state stays small and fast for a full room (12 teams of 4, bots playing)', () => {
  const { state } = fakeGameRun(DATA, { groups: 12, seed: 11, until: 'wrap', drillers: 30 });
  assert.ok(JSON.stringify(state).length < 60000, 'size ' + JSON.stringify(state).length);
  assert.ok(Object.keys(state.players).length >= 20);
  assert.ok(state.events.length <= CONFIG.maxEvents);
  assert.ok(state.seen.length <= CONFIG.seenMax);
});

// ---------- bots and demo helpers ----------

test('botStep: nothing when off; joins, claims, proposes and votes when on; deterministic by seed', () => {
  const s0 = createGame(DATA);
  assert.deepEqual(botStep(s0, T, makeRng(1)), []);
  const a = fakeGameRun(DATA, { groups: 6, seed: 9, until: 'deal', dealSeconds: 120 }).state;
  const b = fakeGameRun(DATA, { groups: 6, seed: 9, until: 'deal', dealSeconds: 120 }).state;
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const c = fakeGameRun(DATA, { groups: 6, seed: 10, until: 'deal', dealSeconds: 120 }).state;
  assert.notEqual(JSON.stringify(a), JSON.stringify(c));
  assert.ok(Object.keys(a.players).every((d) => d.startsWith('bot-')));
  assert.ok(Object.keys(a.teams).length >= 5);
  assert.ok(a.events.some((e) => e.type === 'propose'));
  assert.ok(a.events.some((e) => e.type === 'vote'));
  const plan = botPlan(a);
  assert.equal(plan.length, 6);
  assert.deepEqual(plan.map((p) => p.grp), [12, 11, 10, 9, 8, 7]);   // humans keep groups 1 to 6
});

test('bots act on a human-free alarm: bots on, the room applies botStep messages, a human can still play', () => {
  let s = build([[1, 1, 'nike']], false);
  s = admin(s, { op: 'bots', on: true, groups: 4, seed: 5 }, T);
  const rng = makeRng(2);
  let now = T;
  for (let i = 0; i < 40; i++) {
    now += CONFIG.botEveryMs;
    s = tick(s, now);
    for (const msg of botStep(s, now, rng)) s = reduce(s, msg, now);
  }
  assert.ok(Object.keys(s.teams).length >= 4);
  assert.ok(s.teams[1].members.length === 1);
  s = admin(s, { op: 'phase', phase: 'deal' }, now);
  for (let i = 0; i < 30; i++) {
    now += CONFIG.botEveryMs;
    s = tick(s, now);
    for (const msg of botStep(s, now, rng)) s = reduce(s, msg, now);
  }
  assert.ok(s.deals.length >= 1);
  s = propose(s, 1, 1, 'celsius', 'contract', now + 100);
  assert.ok(s.offers.length > 0);
  s = admin(s, { op: 'bots', on: false }, now + 200);
  assert.deepEqual(botStep(s, now + 300, rng), []);
});

test('invariant: in simulated games every deal is legal, one per company, nothing pending after the window', () => {
  for (const groups of [0, 1, 3, 7, 12]) {
    for (let seed = 1; seed <= 12; seed++) {
      const { state } = fakeGameRun(DATA, { groups, seed, until: 'reveal' });
      assert.equal(state.phase, 'reveal');
      const used = new Set();
      for (const d of state.deals) {
        assert.ok(!used.has(d.a) && !used.has(d.b), 'company in two deals');
        used.add(d.a); used.add(d.b);
        if (d.kind === 'merge') assert.ok(canMerge(DATA.COMPANIES.find((c) => c.id === d.a), DATA.COMPANIES.find((c) => c.id === d.b)));
        if (d.kind === 'buy') assert.ok(canBuy(DATA.COMPANIES.find((c) => c.id === d.a), DATA.COMPANIES.find((c) => c.id === d.b)), 'small bought big');
        assert.ok(d.ga != null || d.gb != null);
      }
      assert.equal(state.offers.filter((o) => o.status === 'pending').length, 0);
      assert.equal(state.ballots.filter((b) => b.status === 'open').length, 0);
      for (const t of Object.values(state.teams)) assert.ok(t.members.length >= 1 && t.members.length <= CONFIG.maxTeam);
    }
  }
});

test('fakeGame: a presenterView for every projector step, no server needed', () => {
  const phases = ['join', 'join', 'join', 'deal', 'reveal', 'mirror', 'mirror', 'drill', 'wrap'];
  for (let step = 0; step <= 8; step++) {
    const v = fakeGame(DATA, { step });
    assert.equal(v.phase, phases[step], 'step ' + step);
    assert.equal(v.step, step);
    assert.ok(v.teams.length >= 5, 'teams at step ' + step);
    JSON.parse(JSON.stringify(v));
  }
  const full = fakeGame(DATA, { step: 2 });
  const partial = fakeGame(DATA, { step: 0 });
  assert.ok(partial.counts.players < full.counts.players);
  assert.ok(full.teams.every((t) => t.co));
  assert.ok(fakeGame(DATA, { step: 3 }).ballots.length >= 1);
  const rv = fakeGame(DATA, { step: 4 });
  assert.ok(rv.deals.length >= 3);
  assert.ok(rv.deals.some((d) => d.revealed));
  assert.ok(fakeGame(DATA, { step: 5 }).deals.every((d) => d.revealed));
  assert.ok(fakeGame(DATA, { step: 7 }).drill.count >= 5);
  assert.equal(fakeGame(DATA, { step: 8 }).summary.benchmark, 0.7);
  assert.equal(fakeGame(DATA, { step: 3, groups: 0 }).teams.length, 0);
  assert.equal(JSON.stringify(fakeGame(DATA, { step: 3 })), JSON.stringify(fakeGame(DATA, { step: 3 })));
});

test('demoPhoneViews: every phone screen in SPEC section 5 has a canned view', () => {
  const v = demoPhoneViews(DATA);
  const need = [
    'group', 'pick', 'waitpick', 'team-joined',
    'intel-ceo', 'intel-cfo', 'intel-dd', 'intel-integ', 'intel-board', 'intel-merged', 'intel-all',
    'floor', 'propose-company', 'propose-kind', 'propose-ally', 'vote', 'vote-incoming', 'waiting', 'deal-done',
    'eyes-up', 'my-result', 'my-result-meh', 'my-result-failed', 'my-result-blocked', 'my-result-solo',
    'drill-acquire', 'drill-merge', 'drill-ally', 'drill-final', 'drill-sent', 'wrap', 'reconnecting',
  ];
  for (const k of need) {
    assert.ok(v[k], 'missing ' + k);
    assert.equal(v[k].screenName, k);
    assert.ok(typeof v[k].screen === 'string');
  }
  assert.equal(v.vote.screen, 'vote');
  assert.equal(v['vote-incoming'].vote.type, 'incoming');
  assert.equal(v.waiting.floor.pendingOut.toName, 'Skims');
  assert.equal(v['deal-done'].screen, 'deal');
  assert.equal(v['eyes-up'].screen, 'eyes');
  assert.equal(v['my-result'].result.outcome, 'success');
  assert.equal(v['my-result-meh'].result.outcome, 'meh');
  assert.equal(v['my-result-failed'].result.outcome, 'failed');
  assert.equal(v['my-result-blocked'].result.blocked, true);
  assert.equal(v['my-result-solo'].result.kind, 'solo');
  assert.equal(v['drill-sent'].drill.sent, true);
  assert.equal(v['intel-dd'].intel.dd.used, 1);
  assert.deepEqual(Object.keys(v['intel-all'].intel), ROLE_IDS);
  for (const r of ROLE_IDS) assert.ok(v['intel-' + (r === 'integ' ? 'integ' : r)].intel[r], r);
  assert.deepEqual(v['propose-ally'].demoUi, { step: 'ally', to: 'skims', kind: 'team' });
  assert.equal(v.reconnecting.demoUi.status, 'reconnecting');
  assert.equal(v.wrap.phase, 'wrap');
  assert.equal(v.group.screen, 'group');
  JSON.parse(JSON.stringify(v));
});

test('copy: no em dash anywhere in the engine, its views or its error text', () => {
  const src = fs.readFileSync(new URL('../shared/engine.js', import.meta.url), 'utf8');
  assert.equal(src.includes(DASH), false);
  const blob = JSON.stringify([demoPhoneViews(DATA), fakeGame(DATA, { step: 4 }), ERR, ROLES]);
  assert.equal(blob.includes(DASH), false);
  for (const [k, text] of Object.entries(ERR)) assert.ok(text.split(' ').length <= 12, k + ' is short');
});

// ---------- council fixes (2026-11-26) ----------

test('council: Due Diligence checks belong to the team, so a role shift keeps the picks and gives no extra checks', () => {
  let s = build([[1, 1, 'nike']]);
  s = apply(s, { t: 'investigate', dev: dev(1, 1), co: 'poppi' });
  s = apply(s, { t: 'investigate', dev: dev(1, 1), co: 'uber' });
  s = apply(s, { t: 'join', dev: dev(1, 2), grp: 1 }, T + 3000);   // a late phone: the DD role moves to it
  const v1 = viewFor(s, dev(1, 1));
  const v2 = viewFor(s, dev(1, 2));
  assert.equal(v1.intel.dd, undefined);
  assert.deepEqual(v2.intel.dd.picks.map((p) => p.co), ['poppi', 'uber']);
  assert.equal(v2.intel.dd.left, 0);
  assert.equal(res(s, { t: 'investigate', dev: dev(1, 2), co: 'celsius' }).reason, ERR.noChecks);
  assert.equal(presenterView(s).teams[0].checks, 2);
});

test('council: a ghost (phone gone longer than awayMs) gives up its role and seat; it gets them back on return', () => {
  let s = build([[4, 3, 'nike']]);
  s = setConnected(s, dev(4, 3), false, T + 1000);                 // the only Due Diligence closes its tab
  s = apply(s, { t: 'join', dev: 'c-new', grp: 4 }, T + 2000);      // and reopens in another browser
  assert.deepEqual(viewFor(s, 'c-new').me.roles, ['integ']);          // still a ghost for a few seconds
  assert.equal(nextAlarm(s), T + 1000 + CONFIG.awayMs);
  s = tick(s, T + 1000 + CONFIG.awayMs);
  assert.equal(s.players[dev(4, 3)].away, true);
  const v = viewFor(s, 'c-new');
  assert.deepEqual(v.me.roles, ['dd']);
  assert.equal(v.team.size, 3);
  assert.equal(presenterView(s).teams[0].away, 1);
  s = apply(s, { t: 'investigate', dev: 'c-new', co: 'poppi' }, T + 40000);
  assert.equal(viewFor(s, 'c-new').intel.dd.picks.length, 1);
  s = setConnected(s, dev(4, 3), true, T + 50000);                 // the old phone comes back
  assert.equal(s.players[dev(4, 3)].away, undefined);
  assert.deepEqual(viewFor(s, dev(4, 3)).me.roles, ['dd']);
  assert.deepEqual(viewFor(s, 'c-new').me.roles, ['integ']);
  assert.equal(viewFor(s, dev(4, 3)).intel.dd.picks.length, 1);    // the team's check stays with the role
});

test('council: ghosts never fill a group, and the presenter can clear away phones or a whole group', () => {
  let s = build([[3, 0, null]], false);
  let now = T;
  for (let i = 0; i < CONFIG.maxTeam; i++) s = apply(s, { t: 'join', dev: 'ghost' + i, grp: 3 }, ++now);
  for (let i = 0; i < CONFIG.maxTeam; i++) s = setConnected(s, 'ghost' + i, false, now);
  assert.equal(res(s, { t: 'join', dev: 'real', grp: 3 }, now + 10).reason, ERR.teamFull);
  s = tick(s, now + CONFIG.awayMs + 1);
  const r = handle(s, m({ t: 'join', dev: 'real', grp: 3 }), now + CONFIG.awayMs + 2);
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.teams[3].members, ['real']);
  let p = build([[5, 2, 'nike']], false);
  p = setConnected(p, dev(5, 2), false, T);
  p = tick(p, T + CONFIG.awayMs);
  p = admin(p, { op: 'purgeAway' }, T + CONFIG.awayMs + 1);
  assert.deepEqual(p.teams[5].members, [dev(5, 1)]);
  p = admin(p, { op: 'clearGroup', grp: 5 }, T + CONFIG.awayMs + 2);
  assert.equal(p.teams[5], undefined);
  assert.equal(isHouse(p, 'nike'), true);
});

test('council: a reversed real pair (Poppi buys PepsiCo) is not "what really happened"', () => {
  assert.equal(scoreDeal(DATA, { a: 'pepsico', b: 'poppi', kind: 'buy' }).real.matched, true);
  assert.equal(scoreDeal(DATA, { a: 'poppi', b: 'pepsico', kind: 'buy' }).real.matched, false);
  assert.equal(scoreDeal(DATA, { a: 'celsius', b: 'pepsico', kind: 'stake' }).real.matched, false);
  assert.equal(scoreDeal(DATA, { a: 'pepsico', b: 'celsius', kind: 'stake' }).real.matched, true);
  assert.equal(scoreDeal(DATA, { a: 'skims', b: 'nike', kind: 'contract' }).real.matched, true);   // no direction
  assert.ok(scoreDeal(DATA, { a: 'poppi', b: 'pepsico', kind: 'buy' }).real.text.length > 0);      // still shown as context
});

test('council: turning practice off removes every bot, its votes and drill answers', () => {
  let s = build([[1, 1, 'nike']], false);
  s = admin(s, { op: 'bots', on: true, groups: 3, seed: 4 }, T);
  s = apply(s, { t: 'join', dev: 'bot-1-h1', grp: 1 }, T + 10);
  s = apply(s, { t: 'join', dev: 'bot-1-h2', grp: 1 }, T + 20);
  let now = T;
  const rng = makeRng(7);
  for (let i = 0; i < 30; i++) { now += CONFIG.botEveryMs; s = tick(s, now); for (const msg of botStep(s, now, rng)) s = handle(s, msg, now).state; }
  s = setPhase(s, 'deal', now);
  // a company nobody holds, so the target is still there after the bots leave
  const house = DATA.COMPANIES.map((c) => c.id).find((id) => id !== 'nike' && isHouse(s, id) && !s.deals.some((d) => d.a === id || d.b === id));
  s = propose(s, 1, 1, house, 'contract', now + 10);
  assert.equal(open(s).length >= 1, true);
  s = admin(s, { op: 'bots', on: false }, now + 20);
  assert.ok(Object.keys(s.players).every((d) => !d.startsWith('bot-')));
  assert.deepEqual(s.teams[1].members, [dev(1, 1)]);
  assert.ok(s.ballots.every((b) => Object.keys(b.votes).every((d) => !d.startsWith('bot-'))));
  // the human is now a team of one: the proposal passed on the human's own YES
  assert.ok(s.offers.some((o) => o.from === 'nike' && o.to === house));
  for (const t of Object.values(s.teams)) assert.ok(t.members.length > 0 || (t.co && s.deals.some((d) => d.a === t.co || d.b === t.co)));
});

test('council: practice bots never take a group a human is in', () => {
  let s = createGame(DATA);
  s = apply(s, { t: 'join', dev: 'human', grp: 12 }, T);
  s = admin(s, { op: 'bots', on: true, groups: 5, seed: 3 }, T);
  assert.deepEqual(botPlan(s).map((p) => p.grp), [11, 10, 9, 8, 7]);
  let now = T;
  const rng = makeRng(11);
  for (let i = 0; i < 40; i++) { now += CONFIG.botEveryMs; s = tick(s, now); for (const msg of botStep(s, now, rng)) s = handle(s, msg, now).state; }
  assert.deepEqual(s.teams[12].members, ['human']);
  assert.equal(s.teams[12].co, null);
  assert.equal(viewFor(s, 'human').screen, 'pick');
});

test('council: the phone log says why an offer ended (declined, ran out, vote stopped)', () => {
  let s = build([[1, 3, 'nike'], [2, 1, 'skims'], [3, 1, 'poppi']]);
  s = propose(s, 1, 1, 'skims', 'contract', T + 1000);
  s = vote(s, 1, 2, true, T + 1100);
  s = apply(s, { t: 'vote', dev: dev(2, 1), yes: false }, T + 1200);
  const d = viewFor(s, dev(1, 1)).log.find((e) => e.type === 'declined');
  assert.equal(d.from, 'nike');
  assert.equal(d.to, 'skims');
  // Nike proposes to Poppi; Skims buys Poppi first: Nike's vote stops with voteCancelled
  s = propose(s, 1, 1, 'poppi', 'contract', T + 2000);
  s = propose(s, 2, 1, 'poppi', 'buy', T + 2100);
  s = apply(s, { t: 'vote', dev: dev(3, 1), yes: true }, T + 2200);
  const c = viewFor(s, dev(1, 2)).log.find((e) => e.type === 'voteCancelled');
  assert.equal(c.to, 'poppi');
  assert.equal(c.why, 'taken');
});

// ---------- round 1 fixes ----------

test('r1: admin CLAIM never gives a group that already made a deal a second company', () => {
  let s = build([[1, 1, 'nike']]);
  s = admin(s, { op: 'deal', from: 'nike', to: 'poppi', kind: 'jv' });
  assert.equal(s.deals.length, 1);
  const r = res(s, { t: 'admin', op: 'claim', grp: 1, co: 'skims' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'Group 1 already has a deal.');
  assert.equal(r.state.teams[1].co, 'nike');
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'olipop', kind: 'contract' }).reason, ERR.haveDeal);
  // a group with a company but no deal can still be switched by hand
  let f = build([[2, 1, 'uber']]);
  f = admin(f, { op: 'claim', grp: 2, co: 'waymo' });
  assert.equal(f.teams[2].co, 'waymo');
  assert.equal(isHouse(f, 'uber'), true);
});

test('r1: BUY has a direction: the buyer must be at least as big as the company it buys', () => {
  assert.equal(canBuy('giant', 'startup'), true);
  assert.equal(canBuy('mid', 'mid'), true);
  assert.equal(canBuy('startup', 'giant'), false);
  assert.equal(canBuy('mid', 'large'), false);
  const d = setPhase(createGame(DATA), 'deal', T);
  assert.equal(validateOffer(d, 'olipop', 'coca-cola', 'buy').reason, 'Too small to buy them. Try TEAM UP.');
  assert.equal(validateOffer(d, 'skims', 'waymo', 'buy').reason, 'Too small to buy them. Try MERGE or TEAM UP.');
  assert.equal(validateOffer(d, 'poppi', 'pepsico', 'merge').reason, 'Too different in size to merge. Try TEAM UP.');
  assert.equal(validateOffer(d, 'coca-cola', 'olipop', 'buy').ok, true);
  const s = build([[1, 1, 'olipop'], [2, 1, 'coca-cola']]);
  const tk = viewFor(s, dev(1, 1)).floor.targets.find((t) => t.co === 'coca-cola');
  assert.deepEqual(tk.kinds, ['contract', 'stake', 'jv']);
  assert.equal(res(s, { t: 'propose', dev: dev(1, 1), to: 'coca-cola', kind: 'buy' }).ok, false);
  assert.equal(res(s, { t: 'admin', op: 'deal', from: 'olipop', to: 'coca-cola', kind: 'buy' }).ok, false);
  const cfo = roleIntel(DATA, 'olipop', 'cfo').rows.find((r) => r.co === 'coca-cola');
  assert.equal(cfo.options.find((o) => o.kind === 'buy').allowed, false);
  assert.equal(roleIntel(DATA, 'coca-cola', 'cfo').rows.find((r) => r.co === 'olipop').options.find((o) => o.kind === 'buy').allowed, true);
  // every real buyer in data.js is at least as big as the company it bought
  for (const p of DATA.REAL_PAIRS.filter((x) => x.kind === 'buy')) {
    assert.ok(canBuy(DATA.COMPANIES.find((c) => c.id === p.a), DATA.COMPANIES.find((c) => c.id === p.b)), p.a + ' buys ' + p.b);
  }
});

test('r1: in a BUY or stake, Overpayment and misalignment hit only the buyer, poor due diligence only the target', () => {
  const risks = (a, b, kind) => scoreDeal(DATA, { a, b, kind }).risks.map((r) => r.co + ':' + r.term).sort();
  assert.deepEqual(risks('spotify', 'nike', 'buy'), ['spotify:integration']);             // Nike is bought: no Nike overpay
  assert.deepEqual(risks('nike', 'skims', 'buy'), ['nike:overpay', 'skims:culture']);      // Nike buys: Nike overpays
  assert.deepEqual(risks('pepsico', 'poppi', 'buy'), ['pepsico:misalign', 'poppi:diligence']);
  assert.deepEqual(risks('poppi', 'pepsico', 'buy'), []);                                  // reversed: neither side applies
  assert.deepEqual(risks('liquid-death', 'poppi', 'stake'), ['poppi:diligence']);
  assert.deepEqual(risks('poppi', 'liquid-death', 'stake'), ['liquid-death:diligence']);
  assert.equal(risks('pepsico', 'coca-cola', 'merge').length, 1);                          // blocked: one regulator card
  assert.deepEqual(risks('poppi', 'olipop', 'merge'), ['poppi:diligence']);   // MERGE: both sides (no culture card: founder meets founder)
  assert.deepEqual(risks('waymo', 'skims', 'merge'), ['skims:culture']);        // a large partner: the culture card hits
  const dd = roleIntel(DATA, 'pepsico', 'dd', { investigated: ['nike', 'poppi', 'skims'] }).picks;
  assert.deepEqual(dd.map((p) => p.side), ['buyer', 'target', null]);
});

test('r1: drill answers only in drill and wrap, capped at maxPlayers devices, long message ids refused', () => {
  const picks = { acquire: { pro: 0, con: 1 }, merge: { pro: 2, con: 3 }, ally: { pro: 1, con: 0 } };
  const j = createGame(DATA);
  assert.equal(res(j, { t: 'drill', dev: 'fake1', picks, final: 'ally' }).reason, ERR.closed);
  assert.equal(res(setPhase(j, 'deal', T), { t: 'drill', dev: 'fake1', picks, final: 'ally' }).ok, false);
  assert.equal(res(setPhase(j, 'wrap', T), { t: 'drill', dev: 'late', picks, final: 'ally' }).reason, ERR.closed);
  const legacy = JSON.parse(JSON.stringify(j));
  delete legacy.drillOpen;
  assert.equal(res(setPhase(legacy, 'wrap', T), { t: 'drill', dev: 'late', picks, final: 'ally' }).ok, true);
  let s = admin(setPhase(j, 'drill', T), { op: 'drillOpen' });
  assert.equal(res(setPhase(s, 'wrap', T), { t: 'drill', dev: 'late', picks, final: 'ally' }).ok, true);
  for (let i = 0; i < CONFIG.maxPlayers; i++) s = apply(s, { t: 'drill', dev: 'd' + i, picks, final: 'merge' });
  assert.equal(Object.keys(s.drills).length, CONFIG.maxPlayers);
  assert.equal(res(s, { t: 'drill', dev: 'one-more', picks, final: 'merge' }).reason, ERR.full);
  assert.equal(res(s, { t: 'drill', dev: 'd3', picks, final: 'ally' }).ok, true);   // a resend still overwrites
  const long = handle(j, { t: 'join', id: 'x'.repeat(CONFIG.maxIdLength + 1), dev: 'a', grp: 1 }, T);
  assert.equal(long.ok, false);
  assert.equal(long.state.players.a, undefined);
  assert.equal(handle(j, { t: 'join', id: 'x'.repeat(CONFIG.maxIdLength), dev: 'a', grp: 1 }, T).ok, true);
});

test('r1: bots off never passes a vote on bot votes partway through removing them', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'skims']], false);
  s = admin(s, { op: 'bots', on: true, groups: 0 }, T);
  for (const d of ['bot-1-h1', 'bot-1-h2', 'bot-1-h3']) s = apply(s, { t: 'join', dev: d, grp: 1 }, T + 1);
  s = setPhase(s, 'deal', T + 2);
  s = propose(s, 2, 1, 'nike', 'contract', T + 10);            // Skims (a team of 1) offers; group 1 votes
  const b = open(s).find((x) => x.type === 'incoming' && x.grp === 1);
  assert.ok(b);
  s = apply(s, { t: 'vote', dev: dev(1, 1), ballot: b.id, yes: false }, T + 20);
  s = apply(s, { t: 'vote', dev: 'bot-1-h2', ballot: b.id, yes: true }, T + 30);
  s = apply(s, { t: 'vote', dev: 'bot-1-h3', ballot: b.id, yes: true }, T + 40);
  assert.equal(s.ballots.find((x) => x.id === b.id).status, 'open');   // 2 YES of 4 is not a majority
  s = admin(s, { op: 'bots', on: false }, T + 50);
  assert.equal(s.deals.length, 0);
  assert.notEqual(s.ballots.find((x) => x.id === b.id).status, 'passed');
  assert.deepEqual(s.teams[1].members, [dev(1, 1)]);
});

test('r1: Clear group stops the group votes first, so clearing never makes a deal', () => {
  let s = build([[3, 4, 'poppi'], [1, 1, 'nike']]);
  s = propose(s, 3, 4, 'olipop', 'buy', T + 10);                // only the proposer said YES (1 of 4)
  assert.equal(open(s).length, 1);
  s = propose(s, 1, 1, 'poppi', 'contract', T + 20);            // Nike offers to Poppi: group 3 votes on it too
  s = admin(s, { op: 'clearGroup', grp: 3 }, T + 30);
  assert.deepEqual(s.deals, []);
  assert.equal(s.teams[3], undefined);
  assert.equal(isHouse(s, 'poppi'), true);
  assert.equal(s.ballots.filter((b) => b.status === 'open').length, 0);
  assert.equal(s.offers.filter((o) => o.status === 'pending').length, 0);
  assert.equal(s.ballots.find((b) => b.grp === 3 && b.type === 'propose').status, 'cancelled');
});

test('r1: practice bots wake the room only while they have something to do', () => {
  let s = createGame(DATA);
  s = admin(s, { op: 'bots', on: true, groups: 3, seed: 2 }, T);
  assert.equal(botsBusy(s), true);
  assert.equal(nextAlarm(s), T + 500);
  assert.equal(nextAlarm(s, { bots: false }), null);            // the room put its bots to sleep
  assert.equal(tick(s, T + 600, { bots: false }), s);            // asleep: nothing runs, nothing to save
  let now = T;
  const rng = makeRng(4);
  for (let i = 0; i < 80 && botsBusy(s); i++) { now += CONFIG.botEveryMs; s = tick(s, now); for (const msg of botStep(s, now, rng)) s = handle(s, msg, now).state; }
  assert.equal(botsBusy(s), false);                               // every bot joined and every bot group picked
  assert.equal(nextAlarm(s), null);
  assert.equal(tick(s, now + 60000), s);                          // no wake-ups while the join screen waits
  s = admin(s, { op: 'phase', phase: 'deal' }, now + 1);
  assert.equal(botsBusy(s), true);
  assert.ok(nextAlarm(s) <= now + 1 + CONFIG.botEveryMs);
  s = setPhase(s, 'wrap', now + 2);
  assert.equal(botsBusy(s), false);
  assert.equal(nextAlarm(s), null);
  // a human group still waiting for its bot teammates keeps the bots busy in the join phase
  let h = createGame(DATA);
  h = apply(h, { t: 'join', dev: 'human', grp: 1 }, T);
  h = admin(h, { op: 'bots', on: true, groups: 0 }, T);
  assert.equal(botsBusy(h), true);
  // in the deal window: busy while a bot group has no deal, idle once every bot group has made one
  let d = createGame(DATA);
  d = admin(d, { op: 'bots', on: true, groups: 0 }, T);
  d = apply(d, { t: 'join', dev: 'bot-12-1', grp: 12 }, T);
  d = apply(d, { t: 'claim', dev: 'bot-12-1', co: 'uber' }, T);
  d = setPhase(d, 'deal', T + 1);
  assert.equal(botsBusy(d), true);
  d = admin(d, { op: 'deal', from: 'uber', to: 'waymo', kind: 'contract' }, T + 2);
  assert.equal(botsBusy(d), false);
  assert.equal(nextAlarm(d), d.dealEndsAt);                       // only the window end is left
});

test('roles: the six M&A prep steps are covered; the Board Member seeks legal and financial advice', () => {
  assert.equal(ROLES.board.video, 'seek legal and financial advice');
  const steps = ROLE_IDS.map((r) => ROLES[r].video);
  assert.equal(new Set(steps).size, 5);
  assert.ok(!steps.includes('communicate effectively'), 'communicate effectively is the whole team share note');
});

test('scoring: a matched real contract that scores MEH carries a trade-off note from data.js KINDS', () => {
  for (const p of DATA.REAL_PAIRS.filter((x) => x.kind === 'contract')) {
    const sc = scoreDeal(DATA, { a: p.a, b: p.b, kind: 'contract' });
    assert.equal(sc.real.matched, true);
    if (sc.outcome === 'meh') assert.equal(sc.real.note, 'Real life picked the safe deal: ' + DATA.KINDS.contract.line);
    else assert.equal(sc.real.note, undefined);
    assert.equal((sc.real.note || '').includes(DASH), false);
    const other = scoreDeal(DATA, { a: p.a, b: p.b, kind: 'jv' });
    assert.equal(other.real.note, undefined, 'no note when the team did not copy real life');
  }
  for (const p of DATA.REAL_PAIRS.filter((x) => x.kind && x.kind !== 'contract')) {
    const sc = scoreDeal(DATA, { a: p.a, b: p.b, kind: p.kind });
    if (sc.outcome !== 'meh') assert.equal(sc.real.note, undefined);
  }
});

test('house: the Computer keeps a free company for every group with no company, plus one for a late group', () => {
  const ids = DATA.COMPANIES.map((c) => c.id);
  // 10 groups claim; 4 companies stay free. Group 11 has joined but not picked.
  let s = build(ids.slice(0, 10).map((co, i) => [i + 1, 1, co]));
  s = apply(s, { t: 'join', dev: dev(11, 1), grp: 11 }, T + 10);
  const free = ids.slice(10);
  assert.equal(presenterView(s).counts.free, 4);
  assert.equal(presenterView(s).counts.held, false);
  // 4 free: one deal leaves 3, still enough for group 11 plus one late group
  s = propose(s, 1, 1, free[0], 'contract');
  assert.equal(s.deals.length, 1);
  assert.equal(presenterView(s).counts.free, 3);
  // 3 free: another house deal would leave 2 for group 11 + reserve... 2 >= 2 is fine; the next one is not
  s = propose(s, 2, 1, free[1], 'contract', T + 1200);
  assert.equal(s.deals.length, 2);
  const pv = presenterView(s);
  assert.equal(pv.counts.free, 2);
  assert.equal(pv.counts.held, true);
  const r = res(s, { t: 'propose', dev: dev(3, 1), to: free[2], kind: 'contract' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, ERR.houseHeld);
  const row = viewFor(s, dev(3, 1)).floor.targets.find((t) => t.co === free[2]);
  assert.equal(row.held, true);
  assert.deepEqual(row.kinds, []);
  // a deal between two groups is still fine
  const t = viewFor(s, dev(3, 1)).floor.targets.find((x) => x.co === ids[4]);
  assert.ok(t.kinds.length > 0 && !t.held);
  // the late group can still pick
  // the presenter's M panel may still hand one out
  const m2 = admin(s, { op: 'deal', from: ids[3], to: free[3], kind: 'contract' }, T + 1250);
  assert.equal(m2.deals.length, 3);
  s = apply(s, { t: 'claim', dev: dev(11, 1), co: free[2] }, T + 1300);
  assert.equal(s.teams[11].co, free[2]);
});

test('house: a vote running when the Computer starts saving its last company ends as held, not taken', () => {
  const ids = DATA.COMPANIES.map((c) => c.id);
  let s = build([...ids.slice(0, 10).map((co, i) => [i + 1, i === 0 ? 3 : 1, co])]);
  s = apply(s, { t: 'join', dev: dev(11, 1), grp: 11 }, T + 10);
  const free = ids.slice(10);
  s = propose(s, 1, 1, free[0], 'contract');               // group 1 (3 phones) opens a vote
  assert.equal(open(s).length, 1);
  s = propose(s, 2, 1, free[1], 'contract', T + 1100);     // 4 -> 3 free
  s = propose(s, 3, 1, free[2], 'contract', T + 1200);     // 3 -> 2 free
  assert.equal(s.deals.length, 2);
  s = vote(s, 1, 2, true, T + 2000);                       // group 1 passes, but 2 free must stay for group 11 + 1
  assert.equal(s.deals.length, 2);
  const ev = s.events.filter((e) => e.type === 'voteCancelled').pop();
  assert.equal(ev.why, 'held');
  assert.ok(/is saved for a new group\.$/.test(ev.text));
});

test('view.deal: offeredToUs is true for the team that said yes, false for the sender, absent for a hand-entered deal', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract');
  s = vote(s, 2, 1, true, T + 2000);
  assert.equal(s.deals.length, 1);
  assert.equal(viewFor(s, dev(1, 1)).deal.offeredToUs, false);
  assert.equal(viewFor(s, dev(2, 1)).deal.offeredToUs, true);
  let h = build([[1, 1, 'nike'], [2, 1, 'skims']]);
  h = admin(h, { op: 'deal', from: 'nike', to: 'skims', kind: 'contract' });
  assert.equal(h.deals.length, 1);
  assert.equal('offeredToUs' in viewFor(h, dev(2, 1)).deal, false);
  assert.equal(viewFor(h, dev(2, 1)).deal.partnerGrp, 1);
});

test('incoming: a second offer waits behind the first, so its 15 s start when the first vote ends', () => {
  let s = build([[1, 1, 'nike'], [3, 1, 'spotify'], [2, 3, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract', T + 1000);
  s = propose(s, 3, 1, 'skims', 'contract', T + 1300);
  const [b1, b2] = open(s).filter((b) => b.type === 'incoming' && b.grp === 2);
  assert.equal(b1.expiresAt, T + 1000 + 15000);
  assert.equal(b2.expiresAt, T + 1000 + 15000 + 15000, 'the second offer queues behind the first');
  // Skims takes 14 s on the first card, then says NO
  s = tick(s, T + 15000);
  s = apply(s, { t: 'vote', dev: dev(2, 1), ballot: b1.id, yes: false }, T + 15000);
  s = apply(s, { t: 'vote', dev: dev(2, 2), ballot: b1.id, yes: false }, T + 15000);
  assert.equal(s.offers[0].status, 'declined');
  const w = s.ballots.find((b) => b.id === b2.id);
  assert.equal(w.status, 'open');
  assert.equal(w.expiresAt, T + 15000 + 15000, 'a full 15 s once it is the front vote');
  assert.equal(viewFor(s, dev(2, 3)).vote.from, 'spotify');
  s = tick(s, T + 15000 + 14000);
  assert.equal(s.offers[1].status, 'pending', 'not declined before the team could see it');
  s = apply(s, { t: 'vote', dev: dev(2, 1), ballot: b2.id, yes: true }, T + 15000 + 14000);
  s = apply(s, { t: 'vote', dev: dev(2, 2), ballot: b2.id, yes: true }, T + 15000 + 14000);
  assert.equal(s.offers[1].status, 'accepted');
  assert.equal(s.deals.length, 1);
});

test('incoming: a queued offer starts its clock early when the vote ahead ends fast', () => {
  let s = build([[1, 1, 'nike'], [3, 1, 'spotify'], [2, 3, 'skims']]);
  s = propose(s, 1, 1, 'skims', 'contract', T + 1000);
  s = propose(s, 3, 1, 'skims', 'contract', T + 1300);
  const [b1, b2] = open(s).filter((b) => b.type === 'incoming' && b.grp === 2);
  s = apply(s, { t: 'vote', dev: dev(2, 1), ballot: b1.id, yes: false }, T + 3000);
  s = apply(s, { t: 'vote', dev: dev(2, 2), ballot: b1.id, yes: false }, T + 3000);
  assert.equal(s.ballots.find((b) => b.id === b2.id).expiresAt, T + 3000 + 15000);
  assert.equal(nextAlarm(s), T + 3000 + 15000);
  s = tick(s, T + 3000 + 15000);
  assert.equal(s.offers[1].status, 'declined', 'silence on the front vote still declines after 15 s');
});

test('r5.4 CFO: a BUY counts the buyer\'s own risk, so red means the BUY loses points unless a partner risk adds more', () => {
  let overpayRed = 0;
  for (const me of DATA.COMPANIES) {
    const i = roleIntel(DATA, me.id, 'cfo');
    for (const r of i.rows) {
      const o = DATA.COMPANIES.find((c) => c.id === r.co);
      const buy = r.options.find((x) => x.kind === 'buy');
      const own = riskApplies(me, 'buy', 'a', o, DATA) ? me.risk.penalty : 0;
      assert.equal(buy.tooExpensive, buy.cost + own > buy.payoff, me.id + ' buys ' + o.id);
      const sc = scoreDeal(DATA, { a: me.id, b: o.id, kind: 'buy' });
      // no partner risk and not blocked: the red flag says exactly whether the BUY loses points
      if (!sc.blocked && sc.risks.every((x) => x.co === me.id)) assert.equal(buy.tooExpensive, sc.value < 0, me.id + ' buys ' + o.id);
      if (me.risk.term === 'overpay' && buy.allowed && buy.tooExpensive && buy.cost <= buy.payoff) overpayRed++;
    }
  }
  assert.ok(overpayRed > 0, 'some BUY turns red only because of the buyer\'s Overpayment card');
});

test('r5.4 join: no group move while that group has a vote open (own proposal or an incoming offer)', () => {
  let s = build([[1, 3, 'nike'], [2, 3, 'coca-cola']]);
  s = propose(s, 1, 1, 'coca-cola', 'contract');
  assert.equal(open(s).length, 1);
  assert.equal(res(s, { t: 'join', dev: dev(1, 2), grp: 5 }).reason, ERR.votingNow);
  assert.equal(s.players[dev(1, 2)].grp, 1);
  s = vote(s, 1, 2, true);
  const inc = open(s).find((b) => b.type === 'incoming' && b.grp === 2);
  assert.ok(inc, 'the offer reached group 2');
  assert.equal(res(s, { t: 'join', dev: dev(2, 3), grp: 6 }).reason, ERR.votingNow);
  // group 1 has no vote open now (its offer waits on group 2): its players may move
  assert.ok(!open(s).some((b) => b.grp === 1));
  s = apply(s, { t: 'join', dev: dev(1, 3), grp: 7 }, T + 2500);
  assert.equal(s.players[dev(1, 3)].grp, 7);
  // once group 2 has voted, its players may move again
  s = vote(s, 2, 1, false, T + 3000);
  s = vote(s, 2, 2, false, T + 3000);
  assert.ok(!open(s).some((b) => b.grp === 2));
  s = apply(s, { t: 'join', dev: dev(2, 3), grp: 6 }, T + 3500);
  assert.equal(s.players[dev(2, 3)].grp, 6);
});

test('r6 leave: no leaving a group while it has a vote open (the vote count stays); after the vote, leaving works', () => {
  let s = build([[1, 3, 'nike'], [2, 3, 'coca-cola']]);
  s = propose(s, 1, 1, 'coca-cola', 'contract');
  s = vote(s, 1, 2, false);
  const b = open(s).find((x) => x.grp === 1);
  const before = JSON.stringify(b.votes);
  const r = res(s, { t: 'leave', dev: dev(1, 2) });
  assert.equal(r.reason, ERR.votingNow);
  assert.equal(r.state.players[dev(1, 2)].grp, 1);
  assert.equal(JSON.stringify(r.state.ballots.find((x) => x.id === b.id).votes), before, 'the NO is still counted');
  // another group (no vote of its own) may leave
  const r2 = res(s, { t: 'leave', dev: dev(2, 3) });
  assert.ok(r2.ok);
  assert.equal(r2.state.players[dev(2, 3)], undefined);
});

test('r6 scoring: a deal with no fit at all fails (Strategic misalignment), even a free contract that scores 0', () => {
  let zero = 0;
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) {
    if (a.id === b.id) continue;
    for (const kind of ['contract', 'stake', 'jv', 'buy', 'merge']) {
      const sc = scoreDeal(DATA, { a: a.id, b: b.id, kind });
      if (sc.fit > 0) continue;
      if (kind === 'contract' && sc.value === 0) zero++;
      assert.equal(sc.outcome, 'failed', a.id + ' + ' + b.id + ' ' + kind + ': value ' + sc.value);
    }
  }
  assert.ok(zero > 0, 'the zero-fit, zero-value contracts (Celsius + Poppi and others) are covered');
  const cp = scoreDeal(DATA, { a: 'celsius', b: 'poppi', kind: 'contract' });
  assert.equal(cp.fit, 0);
  assert.equal(cp.outcome, 'failed');
});

test('r6 viewFor: a device not in the game (no seat, no drill answer) gets the same view whatever its id (the room makes it once)', () => {
  for (const until of ['join', 'deal', 'reveal', 'mirror', 'drill', 'wrap']) {
    const s = fakeGameRun(DATA, { groups: 6, until, seed: 4 }).state;
    const a = JSON.stringify(viewFor(s, 'stranger1'));
    assert.equal(JSON.stringify(viewFor(s, 'other-guest')), a, until);
    assert.equal(JSON.stringify(viewFor(s, '')), a, until);
  }
});

test('ranking credits both groups, sorts equal times numerically and excludes blocked and late entries', () => {
  let s = build([[1, 1, 'nike'], [2, 1, 'skims'], [3, 1, 'uber'], [4, 1, 'pepsico'],
    [5, 1, 'netflix'], [6, 1, 'poppi'], [7, 1, null]]);
  const book = (from, to, kind, elapsed) => {
    s = admin(s, { op: 'deal', from, to, kind }, T + elapsed);
  };
  book('uber', 'doordash', 'merge', 1);
  s.nextDeal = 9;
  book('nike', 'skims', 'contract', 20);
  book('pepsico', 'coca-cola', 'contract', 20);
  book('netflix', 'spotify', 'contract', 10);
  assert.equal(presenterView(s).teamRanking, undefined);
  s = setPhase(s, 'reveal', T + 30);
  book('poppi', 'nike', 'contract', 31); // already taken
  const free = DATA.COMPANIES.find(c => !s.deals.some(d => d.a === c.id || d.b === c.id) && c.id !== 'poppi');
  book('poppi', free.id, 'contract', 32);
  const { rows } = presenterView(s).teamRanking;
  const row = g => rows.find(r => r.grp === g);
  assert.deepEqual([1,2,3,4,5,6,7].map(g => row(g).speed), [2,2,0,1,3,0,0]);
  assert.deepEqual([row(1).closeMs,row(2).closed,row(3).closed,row(6).closed,row(7).dealId], [20,1,0,1,null]);
  assert.deepEqual(rows, [...rows].sort((a,b) => b.total-a.total || b.base-a.base || a.grp-b.grp));
});

test('manual awards are scoped, reversible, idempotent and ordered per reason', () => {
  let s = build([[1,1,null]]);
  const msg = { t:'admin', op:'awardBonus', grp:1, reason:'discussion', on:true, dev:'host', cid:'abc', cn:1 };
  assert.equal(res(s,msg).ok,false);
  s = setPhase(s,'reveal',T);
  for (const patch of [{t:'awardBonus'}, {grp:2}, {reason:'extra'}, {on:1}]) assert.equal(res(s,{...msg,...patch}).ok,false);
  const initial = s;
  for (const reason of ['discussion','negotiation','teamwork','diligence']) s = apply(s,{...msg,reason});
  s = apply(s,{...msg,cn:2});
  assert.equal(presenterView(s).teamRanking.rows[0].manual,4);
  s = apply(s,{...msg,on:false,cn:3});
  s = apply(s,msg);
  assert.equal(presenterView(s).teamRanking.rows[0].total,3);
  assert.equal(presenterView(initial).teamRanking.rows[0].total,0);
});

test('attempt counts survive failed votes and pruning, legacy totals remain unknown', () => {
  let s = build([[1,3,'nike']]);
  s = propose(s,1,1,'nike','buy');
  for (let i=0;i<CONFIG.maxEvents;i++) {
    s = propose(s,1,1,'skims','buy');
    s = vote(s,1,2,false);
    s = vote(s,1,3,false);
  }
  s = propose(s,1,1,'skims','buy');
  s = vote(s,1,2,true);
  s = setPhase(s,'reveal',T+3000);
  let rank = presenterView(JSON.parse(JSON.stringify(s))).teamRanking;
  assert.equal(rank.activityComplete,true);
  assert.deepEqual([rank.rows[0].proposals,rank.rows[0].offers,rank.rows[0].closed],[CONFIG.maxEvents+1,1,1]);
  delete s.activityComplete;
  delete s.activity;
  delete s.deals[0].inMarket;
  delete s.deals[0].closeMs;
  rank = presenterView(s).teamRanking;
  assert.equal(rank.activityComplete,false);
  assert.deepEqual([rank.rows[0].proposals,rank.rows[0].offers,rank.rows[0].closeMs,rank.rows[0].speed],[null,null,null,3]);
});
