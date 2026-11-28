// Practice mode, bot teammates in a human group (worker/botfill.js). The human leads the team:
// bots never propose before the last minute, a human NO is never outvoted, a human YES passes.
// Same alarm order as worker/room.js: tick, then botStep, then humanTeamBotMsgs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../shared/engine.js';
import * as DATA from '../shared/data.js';
import { humanTeamBotMsgs, BOT_PROPOSE_LEFT_MS } from '../worker/botfill.js';

// mode: 'idle' (human never votes), 'no' (human votes NO on every group 1 ballot), 'yes' (YES on every one)
function run(seed, mode) {
  let now = 1e12;
  let s = E.createGame(DATA);
  const ap = (m) => { s = E.handle(s, m, now).state; };
  ap({ t: 'admin', op: 'bots', on: true, groups: 5, seed });
  ap({ t: 'join', dev: 'human1', grp: 1 });
  const rng = E.makeRng(seed * 13);
  const early = [];       // group 1 bot proposals opened with more than a minute left
  const overruled = [];   // group 1 ballots that ended against the human's vote
  const step = () => {
    now += E.CONFIG.botEveryMs;
    const due = E.botsDue(s, now);
    s = E.tick(s, now);
    if (due) {
      for (const m of E.botStep(s, now, rng)) ap(m);
      for (const m of humanTeamBotMsgs(s, now, rng)) {
        if (m.t === 'propose' && m.dev.startsWith('bot-1-') && s.dealEndsAt - now > BOT_PROPOSE_LEFT_MS) early.push(m);
        ap(m);
      }
    }
    if (mode !== 'idle') {
      for (const b of s.ballots) {
        if (b.status === 'open' && b.grp === 1 && b.votes.human1 === undefined) ap({ t: 'vote', dev: 'human1', ballot: b.id, yes: mode === 'yes' });
      }
    }
  };
  for (let i = 0; i < 10; i++) step();
  const co = DATA.COMPANIES.map((c) => c.id).find((id) => !Object.values(s.teams).some((t) => t.co === id));
  ap({ t: 'claim', dev: 'human1', co });
  for (let i = 0; i < 5; i++) step();
  ap({ t: 'admin', op: 'phase', phase: 'deal' });
  const end = s.dealEndsAt;
  while (now < end - E.CONFIG.botEveryMs) step();
  // offers from the engine's bot groups to the human's team, opened with more than a minute left
  const earlyIn = s.ballots.filter((b) => b.grp === 1 && b.type === 'incoming' && end - b.at > BOT_PROPOSE_LEFT_MS);
  for (const b of s.ballots) {
    if (b.grp !== 1 || b.status === 'open' || b.votes.human1 === undefined) continue;
    if ((b.status === 'passed') !== b.votes.human1 && (b.status === 'passed' || b.status === 'failed')) overruled.push(b);
  }
  const team = s.teams[1];
  const deal = s.deals.find((d) => d.a === team.co || d.b === team.co);
  return { s, early, earlyIn, overruled, deal, botProposals: s.ballots.filter((b) => b.grp === 1 && b.type === 'propose').length };
}

test('practice: no bot proposes for, or offers to, a human team before the last minute', () => {
  let anyLateDeal = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const r = run(seed, 'idle');
    assert.equal(r.early.length, 0, 'seed ' + seed + ': a bot proposed for the human team with more than a minute left');
    assert.equal(r.earlyIn.length, 0, 'seed ' + seed + ': a bot group made an offer to the human team with more than a minute left');
    assert.ok(r.s.teams[1].members.some((d) => d.startsWith('bot-')), 'seed ' + seed + ': no bot teammates joined');
    if (r.deal) anyLateDeal++;
  }
  // the team can still end with a deal (late bot proposal or an incoming offer), so the reveal has a card
  assert.ok(anyLateDeal > 0, 'no idle human team ever got a deal');
});

test('practice: a human NO is never outvoted by bot teammates, a human YES always passes', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const no = run(seed, 'no');
    assert.equal(no.overruled.length, 0, 'seed ' + seed + ': bots outvoted the human NO');
    assert.equal(no.deal, undefined, 'seed ' + seed + ': the team got a deal the human voted against');
    const yes = run(seed, 'yes');
    assert.equal(yes.overruled.length, 0, 'seed ' + seed + ': a human YES failed');
  }
});

test('practice: with the human idle, bot teammates still vote after the human-first hold', () => {
  let s = E.createGame(DATA);
  let now = 1e12;
  const ap = (m) => { const r = E.handle(s, m, now); s = r.state; return r; };
  ap({ t: 'admin', op: 'bots', on: true, groups: 5, seed: 3 });
  ap({ t: 'join', dev: 'human1', grp: 1 });
  ap({ t: 'join', dev: 'bot-1-h1', grp: 1 });
  ap({ t: 'join', dev: 'bot-1-h2', grp: 1 });
  const co = DATA.COMPANIES.map((c) => c.id).find((id) => !Object.values(s.teams).some((t) => t.co === id));
  assert.ok(ap({ t: 'claim', dev: 'human1', co }).ok);
  ap({ t: 'admin', op: 'phase', phase: 'deal' });
  const to = DATA.COMPANIES.map((c) => c.id).find((id) => id !== co && E.validateOffer(s, co, id, 'contract').ok);
  assert.ok(ap({ t: 'propose', dev: 'human1', to, kind: 'contract' }).ok);
  const b = s.ballots.find((x) => x.grp === 1 && x.status === 'open');
  // the human proposer may count as YES already; the bots hold for the human only while the human has not voted
  const rng = () => 0;   // always YES
  if (b.votes.human1 === undefined) {
    assert.deepEqual(humanTeamBotMsgs(s, b.at + 9000, rng).filter((m) => m.t === 'vote'), [], 'bots voted before the human had 11 s');
  }
  const votes = humanTeamBotMsgs(s, b.at + 12000, rng).filter((m) => m.t === 'vote' && m.ballot === b.id);
  assert.equal(votes.length, 2);
});

test('practice: bot teammates vote only on the ballot the human phone shows, 11 s after it got there', () => {
  // 3 offers reach a 1 human + 2 bot team at once and the human never answers. The phone shows one vote at
  // a time; the ones behind it wait in line. No bot vote may land on a waiting ballot, or on the front one
  // before the human had it on screen for HUMAN_FIRST_MS.
  let s = E.createGame(DATA);
  let now = 1e12;
  const ap = (m) => { const r = E.handle(s, m, now); s = r.state; return r; };
  ap({ t: 'admin', op: 'bots', on: true, groups: 5, seed: 4 });
  ap({ t: 'join', dev: 'human1', grp: 1 });
  ap({ t: 'join', dev: 'bot-1-h1', grp: 1 });
  ap({ t: 'join', dev: 'bot-1-h2', grp: 1 });
  const free = () => DATA.COMPANIES.map((c) => c.id).find((id) => !Object.values(s.teams).some((t) => t.co === id));
  const co = free();
  assert.ok(ap({ t: 'claim', dev: 'human1', co }).ok);
  for (const g of [2, 3, 4]) {
    ap({ t: 'join', dev: 'snd' + g, grp: g });
    assert.ok(ap({ t: 'claim', dev: 'snd' + g, co: free() }).ok);
  }
  ap({ t: 'admin', op: 'phase', phase: 'deal' });
  for (const g of [2, 3, 4]) {
    const kind = E.KIND_IDS.find((k) => E.validateOffer(s, s.teams[g].co, co, k).ok);
    assert.ok(kind, 'group ' + g + ' has an offer it can make');
    assert.ok(ap({ t: 'propose', dev: 'snd' + g, to: co, kind }).ok);   // a 1 person team passes it at once
  }
  const mine = () => s.ballots.filter((b) => b.grp === 1 && b.type === 'incoming');
  assert.equal(mine().length, 3, 'three offers wait for group 1');
  const rng = () => 0.99;   // bots vote NO and never join, so every offer gets its turn
  const shownAt = {};   // ballot id -> when the human phone first showed it
  const see = () => {
    const v = E.viewFor(s, 'human1', now).vote;
    if (v && shownAt[v.id] === undefined) shownAt[v.id] = now;
  };
  let botVotes = 0;
  see();
  for (let i = 0; i < 400 && mine().some((b) => b.status === 'open'); i++) {
    now += 250;
    s = E.tick(s, now);
    see();
    for (const m of humanTeamBotMsgs(s, now, rng)) {
      if (m.t !== 'vote' || !m.dev.startsWith('bot-1-')) continue;
      const front = E.viewFor(s, 'human1', now).vote;
      assert.equal(m.ballot, front && front.id, 'a bot voted on ' + m.ballot + ' while the phone showed ' + (front && front.id));
      assert.ok(now - shownAt[m.ballot] >= 11000, 'a bot voted on ' + m.ballot + ' after ' + (now - shownAt[m.ballot]) + ' ms on screen');
      botVotes++;
      ap(m);
      see();
    }
  }
  assert.ok(mine().every((b) => b.status !== 'open'), 'every offer got an answer');
  assert.ok(botVotes > 0, 'the bots still voted once the human had their 11 s');
  for (const b of mine()) assert.ok(shownAt[b.id] !== undefined, b.id + ' was decided without reaching the phone');
});

// Round 6: humans who joined after the bot teammates never got the CFO seat (a bot kept it) and the 5th and 6th
// humans were both Board Member. Humans now take the seats first, in join order.
test('practice r6: humans who join after the bot teammates take the seats in join order', () => {
  for (const seed of [1, 2, 3, 7, 11]) {
    let now = 1e12;
    let s = E.createGame(DATA);
    const ap = (m) => { s = E.handle(s, m, now).state; };
    ap({ t: 'admin', op: 'bots', on: true, groups: 3, seed });
    ap({ t: 'join', dev: 'human1', grp: 1 });
    const rng = E.makeRng(seed * 7);
    const step = () => {
      now += E.CONFIG.botEveryMs;
      const due = E.botsDue(s, now);
      s = E.tick(s, now);
      if (due) {
        for (const m of E.botStep(s, now, rng)) ap(m);
        for (const m of humanTeamBotMsgs(s, now, rng)) ap(m);
      }
    };
    for (let i = 0; i < 20; i++) step();
    assert.ok(s.teams[1].members.filter((d) => d.startsWith('bot-')).length >= 2, 'seed ' + seed + ': bot teammates came');
    for (let h = 2; h <= 5; h++) {
      ap({ t: 'join', dev: 'human' + h, grp: 1 });
      step(); step();
    }
    for (let i = 0; i < 20; i++) step();
    const roles = [1, 2, 3, 4, 5].map((h) => E.viewFor(s, 'human' + h).me.roles[0]);
    assert.deepEqual(roles, ['ceo', 'cfo', 'dd', 'integ', 'board'], 'seed ' + seed + ': ' + s.teams[1].members.join(' '));
    assert.equal(s.teams[1].members.filter((d) => d.startsWith('bot-')).length, 0, 'five humans hold the five seats');
    // a human leaves: a bot fills the empty seat at the end, never ahead of a human
    ap({ t: 'leave', dev: 'human5' });
    for (let i = 0; i < 20; i++) step();
    const m = s.teams[1].members;
    assert.ok(m.findIndex((d) => d.startsWith('bot-')) > m.lastIndexOf('human4'), 'bots sit after the humans: ' + m.join(' '));
    assert.equal(E.botsBusy(s), false, 'nothing left for the bots to fix: ' + m.join(' '));
  }
});

test('practice r6: a group full of humans and bot teammates still lets the next human in (a bot gives up its seat)', () => {
  const now = 1e12;
  let s = E.createGame(DATA);
  const ap = (m) => { const r = E.handle(s, m, now); s = r.state; return r; };
  ap({ t: 'admin', op: 'bots', on: true, groups: 2, seed: 3 });
  ap({ t: 'join', dev: 'human1', grp: 1 });
  for (let i = 1; i <= 3; i++) ap({ t: 'join', dev: 'bot-1-h' + i, grp: 1 });
  let h = 2;
  while (s.teams[1].members.length < E.CONFIG.maxTeam) ap({ t: 'join', dev: 'human' + h++, grp: 1 });
  const r = ap({ t: 'join', dev: 'human' + h, grp: 1 });
  assert.ok(r.ok, r.reason);
  assert.equal(s.teams[1].members.length, E.CONFIG.maxTeam);
  assert.ok(!s.players['bot-1-h3'], 'the newest bot teammate left');
  // a group of humans only stays full
  let t = E.createGame(DATA);
  for (let i = 1; i <= E.CONFIG.maxTeam; i++) t = E.handle(t, { t: 'join', dev: 'p' + i, grp: 2 }, now).state;
  assert.equal(E.handle(t, { t: 'join', dev: 'p9', grp: 2 }, now).ok, false);
});
