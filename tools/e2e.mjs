// THE DEAL FLOOR: scripted end-to-end game against a running server (integration check).
//   node tools/e2e.mjs [--url http://localhost:8787]
// Uses the real shared/client.js exactly like the pages do. One full game:
//   - groups 1, 2, 3 and 4 join with 1, 2, 3 and 5 phones; group 5 is claimed by hand with no phones (absent);
//     group 6 has one phone that claims and then goes away
//   - roles by team size, waiting-for-pick, claims
//   - a failed team vote, a size error, a declined incoming offer, an accepted incoming offer,
//     a house accept, a blocked deal, an offer to the absent group that times out, investigations (and their limit)
//   - practice bots join and play, a phone reload keeps its place, a presenter refresh resumes the room
//   - reveal one deal at a time, mirrors, the drill (with a late phone), wrap
// Prints PASS or FAIL with every failed check.
import { connect, createRoom } from '../shared/client.js';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const BASE = String(arg('url', 'http://localhost:8787')).replace(/\/+$/, '');
const t0 = performance.now();
const stamp = () => ((performance.now() - t0) / 1000).toFixed(1).padStart(5) + 's';
const log = (...a) => console.log(stamp(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let passes = 0;
const check = (ok, label) => {
  if (ok) { passes++; console.log(stamp(), '  ok  ', label); } else { errors.push(label); console.log(stamp(), '  FAIL', label); }
  return ok;
};

async function waitFor(fn, ms = 6000) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    try { if (fn()) return true; } catch (e) { /* not yet */ }
    await sleep(40);
  }
  return false;
}

let ROOM;
let KEY;
let pres = null;
let pv = null;

function openPresenter() {
  pv = null;
  const c = connect({ room: ROOM, key: KEY, dev: 'e2epres', base: BASE, onState: (v) => { pv = v; } });
  return c;
}

class Phone {
  constructor(name) {
    this.name = name;
    this.dev = 'e2e' + name;
    this.view = null;
    this.views = [];
    this.open();
  }
  open() {
    this.view = null;
    this.conn = connect({
      room: ROOM, dev: this.dev, base: BASE,
      onState: (v) => {
        this.view = v;
        if (v.teams || v.events || v.deals) errors.push(this.name + ' got presenter data');
      },
    });
  }
  async send(msg) { return this.conn.send(msg); }
  close() { this.conn.close(); }
  get v() { return this.view || {}; }
}

const admin = (msg) => pres.admin(msg);
const team = (grp) => pv && pv.teams.find((t) => t.grp === grp);
const dealOf = (co) => pv && pv.deals.find((d) => d.a === co || d.b === co);
const evAfter = (id, type, f = () => true) => pv && pv.events.find((e) => e.id > id && e.type === type && f(e));
const lastEv = () => (pv && pv.events.length ? pv.events[pv.events.length - 1].id : 0);
const sameRoles = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  log('end-to-end game against', BASE);
  const made = await createRoom({ base: BASE });
  ROOM = made.room; KEY = made.key;
  log('room', ROOM);
  pres = openPresenter();
  check(await waitFor(() => pv && pv.phase === 'join' && pv.step === 0), 'presenter connected, step 0, phase join');

  // ---------- joins ----------
  const P = {};
  const sizes = { 1: 1, 2: 2, 3: 3, 4: 5, 6: 1 };
  for (const [g, n] of Object.entries(sizes)) for (let i = 1; i <= n; i++) P['g' + g + 'p' + i] = new Phone('g' + g + 'p' + i);
  const all = Object.values(P);
  check(await waitFor(() => all.every((p) => p.v.screen === 'group')), 'every new phone sees the group screen');
  // first members first, so join order (and so roles) is known
  for (let i = 1; i <= 5; i++) {
    for (const g of Object.keys(sizes)) {
      const p = P['g' + g + 'p' + i];
      if (!p) continue;
      const r = await p.send({ t: 'join', grp: Number(g) });
      if (!r.ok) check(false, p.name + ' join: ' + r.reason);
      await waitFor(() => p.v.me && p.v.me.grp === Number(g), 3000);
    }
  }
  check(await waitFor(() => all.every((p) => p.v.me)), 'all 12 phones joined');
  check(P.g3p1.v.screen === 'pick' && P.g3p2.v.screen === 'waitpick', 'first member picks, the others wait (pick / waitpick)');
  check(P.g2p1.v.groups === null && P.g1p1.v.pick && P.g1p1.v.pick.companies.length === 14, 'pick screen lists 14 companies');

  // roles by team size (docs/VIEWS.md section 1)
  check(sameRoles(P.g1p1.v.me.roles, ['ceo', 'cfo', 'dd', 'integ', 'board']) && P.g1p1.v.me.solo, 'solo phone gets all five roles');
  check(sameRoles(P.g2p1.v.me.roles, ['ceo', 'integ']) && sameRoles(P.g2p2.v.me.roles, ['cfo', 'dd', 'board']), 'two-person team roles');
  check(sameRoles(P.g3p1.v.me.roles, ['ceo', 'board']) && sameRoles(P.g3p2.v.me.roles, ['cfo', 'integ']) && sameRoles(P.g3p3.v.me.roles, ['dd']), 'three-person team roles');
  check(['ceo', 'cfo', 'dd', 'integ', 'board'].every((r, i) => P['g4p' + (i + 1)].v.me.role === r), 'five-person team: one role each');

  // ---------- claims ----------
  const CO = { 1: 'poppi', 2: 'skims', 3: 'nike', 4: 'pepsico', 6: 'netflix' };
  const byWait = await P.g3p2.send({ t: 'claim', co: 'nike' });   // anyone in the group may pick
  check(byWait.ok, 'a waiting member can pick for the group');
  for (const g of [1, 2, 4, 6]) {
    const r = await P['g' + g + 'p1'].send({ t: 'claim', co: CO[g] });
    if (!r.ok) check(false, 'claim ' + CO[g] + ': ' + r.reason);
  }
  const again = await P.g3p1.send({ t: 'claim', co: 'celsius' });
  check(!again.ok && /already picked/i.test(again.reason), 'second pick refused: "' + again.reason + '"');
  const taken = await P.g6p1.send({ t: 'claim', co: 'nike' });
  check(!taken.ok, 'taken company refused');
  const ab = await admin({ op: 'claim', grp: 5, co: 'spotify' });
  check(ab.ok, 'presenter gives Spotify to absent group 5 (no phones)');
  check(await waitFor(() => all.every((p) => p.v.team && p.v.team.co === CO[p.v.me.grp])), 'every phone shows its team company');
  check(all.every((p) => p.v.screen === 'team' && p.v.intel && Object.keys(p.v.intel).length === p.v.me.roles.length), 'team screen with one intel entry per role');
  check(P.g3p1.v.team.name === 'Nike' && P.g3p1.v.team.size === 3, 'team card: name and size');
  check(await waitFor(() => team(5) && team(5).co === 'spotify' && team(5).size === 0), 'presenter: group 5 holds Spotify with 0 phones');

  // group 6 phone goes away (absent phone)
  P.g6p1.close();
  check(await waitFor(() => team(6) && team(6).connected === 0, 8000), 'presenter sees group 6 phone disconnected');

  // ---------- deal window ----------
  for (const s of [1, 2, 3]) await admin({ op: 'step', step: s });
  check(await waitFor(() => pv.phase === 'deal' && pv.timer.endsAt && P.g4p1.v.screen === 'floor'), 'step 3 opens the deal window; phones on the floor');
  const leftMs = pv.timer.endsAt - pv.now;
  check(leftMs > 595_000 && leftMs <= 600_000, 'window is 10:00 (' + Math.round(leftMs / 1000) + ' s left)');

  // size rule
  const big = await P.g4p1.send({ t: 'propose', to: 'poppi', kind: 'merge' });
  check(!big.ok && /size/i.test(big.reason), 'MERGE giant + startup refused: "' + big.reason + '"');

  // a team vote that fails (group 4, five members: 3 NO)
  let e0 = lastEv();
  let r = await P.g4p1.send({ t: 'propose', to: 'celsius', kind: 'contract' });
  check(r.ok, 'group 4 CEO proposes TEAM UP contract to Celsius');
  check(await waitFor(() => ['g4p2', 'g4p3', 'g4p4', 'g4p5'].every((n) => P[n].v.screen === 'vote' && P[n].v.vote && P[n].v.vote.type === 'propose')), 'all 4 teammates get the vote popup');
  check(/Your CEO wants to/.test(P.g4p2.v.vote.text), 'popup names the role: "' + P.g4p2.v.vote.text + '"');
  check(P.g4p1.v.screen === 'floor' && P.g4p1.v.floor.proposal && P.g4p1.v.floor.canPropose === false, 'proposer sees the vote in progress, cannot propose again');
  const busy = await P.g4p2.send({ t: 'propose', to: 'olipop', kind: 'buy' });
  check(!busy.ok, 'one proposal under vote per team: "' + busy.reason + '"');
  check(await waitFor(() => pv.ballots.some((b) => b.grp === 4 && b.status === 'open')), 'presenter sees the team voting ring');
  for (const n of ['g4p2', 'g4p3', 'g4p4']) await P[n].send({ t: 'vote', yes: false, ballot: P[n].v.vote.id });
  check(await waitFor(() => evAfter(e0, 'voteResult', (e) => e.grp === 4 && e.passed === false)), 'vote fails with 3 NO of 5');
  check(await waitFor(() => P.g4p5.v.screen === 'floor' && !P.g4p5.v.vote), 'the last voter popup closes when the vote ends');

  // blocked deal: group 4 (PepsiCo) BUY Coca-Cola (house). 3 YES of 5 passes.
  e0 = lastEv();
  r = await P.g4p2.send({ t: 'propose', to: 'coca-cola', kind: 'buy' });
  check(r.ok, 'group 4 CFO proposes BUY Coca-Cola');
  await waitFor(() => P.g4p3.v.vote && P.g4p4.v.vote);
  check(/Your CFO wants to BUY Coca-Cola/.test(P.g4p3.v.vote.text), 'vote text: "' + (P.g4p3.v.vote && P.g4p3.v.vote.text) + '"');
  await P.g4p3.send({ t: 'vote', yes: true, ballot: P.g4p3.v.vote.id });
  await P.g4p4.send({ t: 'vote', yes: true, ballot: P.g4p4.v.vote.id });
  check(await waitFor(() => dealOf('pepsico')), 'house accepts at once: PepsiCo + Coca-Cola deal');
  check(!!evAfter(e0, 'blocked', (e) => e.a === 'pepsico' || e.b === 'pepsico'), 'presenter gets a blocked event (gavel)');
  check(!!evAfter(e0, 'accepted', (e) => e.house === true), 'accepted event marks the house');
  check(await waitFor(() => ['g4p1', 'g4p5'].every((n) => P[n].v.screen === 'deal' && P[n].v.deal && P[n].v.deal.partner === 'coca-cola')), 'every group 4 phone shows "Deal made"');

  // investigations: group 3 Due Diligence (phone 3) has 2 checks
  r = await P.g3p3.send({ t: 'investigate', co: 'skims' });
  check(r.ok, 'DD checks Skims');
  r = await P.g3p3.send({ t: 'investigate', co: 'olipop' });
  check(r.ok, 'DD checks Olipop');
  r = await P.g3p3.send({ t: 'investigate', co: 'uber' });
  check(!r.ok && /both checks/i.test(r.reason), 'third check refused: "' + r.reason + '"');
  r = await P.g3p1.send({ t: 'investigate', co: 'uber' });
  check(!r.ok && /Due Diligence/i.test(r.reason), 'non-DD refused: "' + r.reason + '"');
  r = await P.g3p3.send({ t: 'investigate', co: 'nike' });
  check(!r.ok, 'own company refused');
  check(await waitFor(() => P.g3p3.v.intel.dd.used === 2 && P.g3p3.v.intel.dd.picks.length === 2 && P.g3p3.v.intel.dd.picks.every((k) => k.label && k.text)), 'DD phone shows 2 risk cards');
  check(!P.g3p1.v.intel.dd, 'risk cards stay on the DD phone only');

  // incoming offer, declined: group 3 (Nike) TEAM UP contract to Skims (group 2)
  e0 = lastEv();
  r = await P.g3p1.send({ t: 'propose', to: 'skims', kind: 'contract' });
  await waitFor(() => P.g3p2.v.vote);
  await P.g3p2.send({ t: 'vote', yes: true, ballot: P.g3p2.v.vote.id });
  check(await waitFor(() => P.g2p1.v.vote && P.g2p1.v.vote.type === 'incoming' && P.g2p2.v.vote), 'group 2 gets the INCOMING offer vote on both phones');
  check(/Nike wants to/.test(P.g2p1.v.vote.text), 'incoming text: "' + P.g2p1.v.vote.text + '"');
  check(await waitFor(() => P.g3p1.v.floor && P.g3p1.v.floor.pendingOut && P.g3p1.v.floor.pendingOut.to === 'skims'), 'group 3 sees "Waiting for Skims"');
  await P.g2p1.send({ t: 'vote', yes: false, ballot: P.g2p1.v.vote.id });
  await P.g2p2.send({ t: 'vote', yes: false, ballot: P.g2p2.v.vote.id });
  check(await waitFor(() => evAfter(e0, 'declined', (e) => e.to === 'skims')), 'Skims declines (2 NO of 2)');
  check(await waitFor(() => !P.g3p1.v.floor.pendingOut), 'group 3 offer cleared after the decline');

  // incoming offer, accepted: group 3 BUY Skims
  e0 = lastEv();
  r = await P.g3p3.send({ t: 'propose', to: 'skims', kind: 'buy' });
  check(r.ok, 'group 3 DD proposes BUY Skims');
  await waitFor(() => P.g3p1.v.vote);
  await P.g3p1.send({ t: 'vote', yes: true, ballot: P.g3p1.v.vote.id });
  check(await waitFor(() => P.g2p1.v.vote && P.g2p1.v.vote.type === 'incoming'), 'group 2 gets the second offer');
  await P.g2p1.send({ t: 'vote', yes: true, ballot: P.g2p1.v.vote.id });
  check(await waitFor(() => !!P.g2p2.v.vote) && true, 'vote still open after 1 YES of 2 (needs more than half)');
  await P.g2p2.send({ t: 'vote', yes: true, ballot: P.g2p2.v.vote.id });
  check(await waitFor(() => dealOf('nike') && dealOf('nike').kind === 'buy'), 'Skims accepts: Nike BUY Skims deal');
  check(await waitFor(() => P.g2p2.v.screen === 'deal' && P.g3p2.v.screen === 'deal'), 'both teams show "Deal made"');

  // absent group: group 1 (solo) offers to Spotify (group 5, nobody there) -> times out -> declined
  e0 = lastEv();
  r = await P.g1p1.send({ t: 'propose', to: 'spotify', kind: 'stake' });
  check(r.ok, 'solo group 1 proposes a stake in Spotify (absent group)');
  check(await waitFor(() => P.g1p1.v.floor && P.g1p1.v.floor.pendingOut && P.g1p1.v.floor.pendingOut.to === 'spotify'), 'solo vote passes at once; offer waits on Spotify');
  check(await waitFor(() => evAfter(e0, 'declined', (e) => e.to === 'spotify') || evAfter(e0, 'voteResult', (e) => e.grp === 5 && !e.passed), 22000), 'absent group: vote fails at the 15 s timeout (alarm)');

  // phone reload mid-game keeps its place
  const before = JSON.stringify({ me: P.g4p3.v.me, team: P.g4p3.v.team && P.g4p3.v.team.co, screen: P.g4p3.v.screen });
  P.g4p3.close();
  await sleep(400);
  P.g4p3.open();
  check(await waitFor(() => P.g4p3.v.me), 'reloaded phone gets a view');
  const after = JSON.stringify({ me: { ...P.g4p3.v.me }, team: P.g4p3.v.team && P.g4p3.v.team.co, screen: P.g4p3.v.screen });
  check(before === after, 'phone reload keeps group, role, team and screen');

  // house accept: group 1 BUY Olipop
  e0 = lastEv();
  r = await P.g1p1.send({ t: 'propose', to: 'olipop', kind: 'buy' });
  check(r.ok && (await waitFor(() => dealOf('poppi'))), 'house accepts Poppi BUY Olipop at once');

  // practice bots join and play. Waits: 30 s for 4 claims, 75 s for a bot deal. In this room most companies are taken
  // (humans, Spotify held by an empty group 5, a house company saved for late groups), so the bots mostly trade with
  // each other: an engine run of 1000 games in this state makes 1 bot deal within 75 s 99% of the time, but 2 only
  // 81% (the same before and after round 5.5), so the old "2 bot deals" check failed about 1 run in 5.
  r = await admin({ op: 'bots', on: true, groups: 5 });
  check(r.ok, 'bots on (5 groups)');
  check(await waitFor(() => pv.bots.on && pv.teams.filter((t) => t.grp >= 8 && t.co).length >= 4, 30000), 'bot groups joined and claimed (' + pv.teams.filter((t) => t.grp >= 8 && t.co).length + ' of 5 so far; one may arrive late, by design)');
  // Bot teammates fill a human team only until it has a deal. Group 6's phone is away, so a bot teammate is its
  // CEO and can accept an incoming bot offer before the second bot arrives (council fix 8). Either is correct.
  const g6bots = () => team(6).members.filter((m) => m.bot).length;
  const g6ok = await waitFor(() => g6bots() >= 2 || (g6bots() >= 1 && dealOf(team(6).co)), 20000);
  check(g6ok, 'bot teammates joined the human group 6 (' + g6bots() + ' bots' + (dealOf(team(6).co) ? ', team already dealt' : '') + ')');
  const botDeals = await waitFor(() => pv.deals.filter((d) => d.ga >= 8 || d.gb >= 8).length >= 1, 75000);
  check(botDeals, 'bots made deals (' + pv.deals.length + ' deals in the room)');
  check(pv.recentBallots.some((b) => b.grp >= 8) || pv.events.some((e) => e.type === 'vote' && e.grp >= 8), 'bots voted');

  // presenter refresh resumes the room
  const seqBefore = pv.seq;
  const teamsBefore = pv.teams.length;
  pres.close();
  await sleep(300);
  pres = openPresenter();
  check(await waitFor(() => pv && pv.gen === 1 && pv.teams.length === teamsBefore && pv.seq >= seqBefore && pv.phase === 'deal'), 'presenter refresh resumes the same room (same game, teams and phase)');

  // ---------- reveal ----------
  await admin({ op: 'bots', on: false });
  await admin({ op: 'step', step: 4 });
  check(await waitFor(() => pv.phase === 'reveal' && all.filter((p) => p !== P.g6p1).every((p) => p.v.screen === 'eyes')), 'step 4: every phone shows "Eyes up!"');
  check(pv.offers.length === 0 && pv.ballots.length === 0, 'window end cleared pending offers and votes');
  const order = pv.deals.slice();
  const nikeDeal = dealOf('nike');
  await admin({ op: 'reveal', deal: nikeDeal.id });
  check(await waitFor(() => P.g2p1.v.screen === 'result' && P.g3p1.v.screen === 'result'), 'revealed deal: both teams see the result card');
  check(P.g4p1.v.screen === 'eyes' && P.g1p1.v.screen === 'eyes', 'unrevealed teams stay on "Eyes up!"');
  const res = P.g3p1.v.result;
  check(res && res.kind === 'deal' && ['success', 'meh', 'failed'].includes(res.outcome) && typeof res.value === 'number', 'result card: outcome ' + (res && res.outcome) + ', value ' + (res && res.value));
  await admin({ op: 'reveal', deal: dealOf('pepsico').id });
  check(await waitFor(() => P.g4p2.v.screen === 'result' && P.g4p2.v.result.blocked === true && P.g4p2.v.result.outcome === 'failed'), 'blocked deal card: failed, blocked');
  for (const d of order) await admin({ op: 'reveal', deal: d.id });
  check(await waitFor(() => pv.deals.every((d) => d.revealed)), 'all deals revealed');
  check(await waitFor(() => P.g1p1.v.screen === 'result'), 'solo team result visible');

  // mirrors
  await admin({ op: 'step', step: 5 });
  check(await waitFor(() => pv.phase === 'mirror' && P.g4p5.v.screen === 'result'), 'step 5 mirror: phones keep their result');
  await admin({ op: 'step', step: 6 });

  // drill, with a late phone that never joined a group
  const late = new Phone('late1');
  await admin({ op: 'step', step: 7 });
  const drillers = all.filter((p) => p !== P.g6p1).concat([late]);
  check(await waitFor(() => pv.drill?.stage === 'intro'), 'step 7 begins with the delivery case story');
  await admin({ op: 'drillOpen' });
  check(await waitFor(() => drillers.every((p) => p.v.screen === 'drill' && p.v.drill?.stage === 'open')), 'opening the ballot admits every phone, including the late arrival');
  const bad = await P.g1p1.send({ t: 'drill', picks: { acquire: { pro: 0 } }, final: 'merge' });
  check(!bad.ok, 'incomplete drill refused: "' + bad.reason + '"');
  let n = 0;
  for (const p of drillers) {
    const picks = { acquire: { pro: n % 4, con: (n + 1) % 4 }, merge: { pro: (n + 2) % 4, con: n % 4 }, ally: { pro: 1, con: 3 } };
    const rr = await p.send({ t: 'drill', picks, final: ['acquire', 'merge', 'ally'][n % 3] });
    if (!rr.ok) check(false, p.name + ' drill: ' + rr.reason);
    n++;
  }
  check(await waitFor(() => drillers.every((p) => p.v.drill && p.v.drill.sent)), 'every phone shows "Sent!"');
  check(await waitFor(() => pv.drill.sent === drillers.length), 'presenter drill tally counts ' + drillers.length + ' humans (got ' + pv.drill.sent + ')');
  const resend = await P.g1p1.send({ t: 'drill', picks: { acquire: { pro: 3, con: 3 }, merge: { pro: 3, con: 3 }, ally: { pro: 3, con: 3 } }, final: 'ally' });
  check(resend.ok && (await waitFor(() => pv.drill.sent === drillers.length)), 'a changed pick overwrites, count stays');

  // wrap
  await admin({ op: 'step', step: 8 });
  check(await waitFor(() => drillers.every((p) => p.v.screen === 'wrap' && p.v.wrap)), 'step 8: every phone on wrap');
  const w = P.g3p1.v.wrap;
  check(w && w.benchmark === 0.7 && w.total === pv.summary.total && Math.abs(w.failureRate - pv.summary.failureRate) < 1e-9, 'wrap failure rate ' + Math.round(w.failureRate * 100) + '% of ' + w.total + ' deals matches the projector');

  // the absent phone comes back late: still in its group
  P.g6p1.open();
  check(await waitFor(() => P.g6p1.v.me && P.g6p1.v.me.grp === 6 && P.g6p1.v.screen === 'wrap'), 'absent phone returns to its group and the wrap');

  for (const p of all.concat([late])) p.close();
  pres.close();
}

let code = 1;
try {
  await main();
  code = errors.length ? 1 : 0;
} catch (e) {
  errors.push('crashed: ' + (e && e.stack ? e.stack : e));
}
console.log('');
console.log(passes + ' checks passed, ' + errors.length + ' failed');
if (code === 0) console.log('E2E PASS');
else console.log('E2E FAIL\n  ' + errors.join('\n  '));
await sleep(100);
process.exit(code);
