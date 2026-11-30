// THE DEAL FLOOR: game engine v2. Pure logic: no DOM, no I/O, no Date.now (callers pass `now`).
// Spec: SPEC.md sections 2, 3 and 7. Exact JSON shapes: docs/VIEWS.md.
//
// The Durable Object is the only caller of handle/reduce/tick/setConnected. It persists the state with
// JSON.stringify and revives it with JSON.parse: the state is plain JSON. The big `data` object is NOT part of
// the persisted state (it is a hidden, non-enumerable property); after a JSON round trip the engine falls back
// to the data.js it imports, so nothing has to be re-attached.
//
// Teams are discussion groups. Each phone is a player inside a team. Roles come from join order (rolesFor).
// Proposals go to a team vote; a passed proposal becomes an offer; an offer to a claimed company goes to
// that team's vote; an offer to an unclaimed ("house") company is accepted at once.

import * as DEFAULT_DATA from './data.js';

export const PHASES = ['join', 'deal', 'reveal', 'mirror', 'drill', 'wrap'];
// Projector steps 0..8 and the phase each one runs in (phones follow the phase).
export const STEP_PHASE = ['join', 'join', 'join', 'deal', 'reveal', 'mirror', 'mirror', 'drill', 'wrap'];
export const KIND_IDS = ['buy', 'merge', 'contract', 'stake', 'jv'];
export const ROLE_IDS = ['ceo', 'cfo', 'dd', 'integ', 'board'];

// Labels come from the M&A video's six prep steps [7:46-9:18]. The sixth, "seek legal and financial advice", is the
// Board Member's (it watches the regulators). "communicate effectively" belongs to the whole team: the phone's
// "Share what you see with your team!" note.
export const ROLES = {
  ceo:   { id: 'ceo',   label: 'CEO',              who: 'CEO',                 line: 'sets the strategy',      video: 'develop a clear strategy' },
  cfo:   { id: 'cfo',   label: 'CFO',              who: 'CFO',                 line: 'knows the prices',       video: 'secure financing' },
  dd:    { id: 'dd',    label: 'Due Diligence',    who: 'Due Diligence lead',  line: 'finds hidden risks',     video: 'conduct due diligence' },
  integ: { id: 'integ', label: 'Integration Lead', who: 'Integration Lead',    line: 'sees who fits',          video: 'plan for integration' },
  board: { id: 'board', label: 'Board Member',     who: 'Board Member',        line: 'watches the regulators', video: 'seek legal and financial advice' },
};

// Teaching-model constants. Tuned by tools/sim.mjs. Change numbers here only.
export const CONFIG = {
  dealSeconds: 600,
  fitPerMatch: 10,
  audienceBonus: 5,
  successAt: 15,
  blockedValue: -30,
  // BUY vs MERGE is a real trade-off (data.js KINDS and DRILL lines): BUY owns the target outright, so it keeps the
  // most fit, but pays the premium (the biggest price) and the buyer's Overpayment card. MERGE pays no premium, but
  // two leadership teams share one company ("Who leads?"), so it keeps less fit and still costs something to combine.
  // So BUY wins a big fit; MERGE wins when the buyer carries an Overpayment risk or the fit is small.
  share: { buy: 1.3, merge: 1.1, jv: 0.7, stake: 0.6, contract: 0.4 },
  cost: { buy: 6, merge: 4, jv: 5, stake: 3, contract: 0 },
  voteSeconds: 15,        // a vote with no clear majority ends here: YES > NO passes
  investigations: 2,      // checks per team (whoever holds Due Diligence uses them)
  maxGroup: 12,           // groups are numbered 1..12
  maxTeam: 8,             // seated phones per group (the game is built for 1-6)
  awayMs: 25000,          // a phone gone this long gives up its seat and role (a reopened browser, a closed tab)
  maxPlayers: 150,
  maxEvents: 200,         // events feed length
  keepBallots: 12,        // resolved ballots kept in the state
  keepOffers: 30,         // resolved offers kept in the state
  seenMax: 200,           // message ids remembered for duplicate rejection
  maxIdLength: 96,        // a longer message id is refused (keeps the remembered ids small)
  botEveryMs: 3000,       // bots act this often (the room's alarm)
  benchmarkFail: 0.7,     // "vs 70%" on the wrap screen (SPEC section 2, step 6)
};

// Error reasons phones show. Short, plain words. {name} and {n} are filled in.
export const ERR = {
  bad:          'Something went wrong. Try again.',
  closed:       'Not open right now.',
  closedWindow: 'The deal window is not open.',
  joinFirst:    'Join a group first.',
  badGroup:     'Pick a group from 1 to 12.',
  full:         'The room is full.',
  teamFull:     'That group is full.',
  alreadyPicked: 'Your group already picked.',
  taken:        'Group {n} has that one.',
  hasDeal:      '{name} already has a deal.',
  haveDeal:     'You already have a deal.',
  pickCompany:  'Pick a company first.',
  pickKind:     'Pick BUY, MERGE or TEAM UP.',
  sameCompany:  'Pick a different company.',
  noCompany:    'Your group has not picked yet.',
  votingNow:    'Your team is voting now.',
  mergeSize:    'Too different in size to merge. Try {alt}.',
  buySize:      'Too small to buy them. Try {alt}.',
  groupHasDeal: 'Group {n} already has a deal.',
  noVote:       'No vote is open.',
  notDD:        'Only Due Diligence can check.',
  noChecks:     'You used both checks.',
  ownCompany:   'That is your own company.',
  badDrill:     'Pick all six first.',
  noDeal:       'No deal to change.',
  noOffer:      'That offer is gone.',
  houseHeld:    'Saved for a group with no company.',
  noPlayer:     'That phone is not in the game.',
  almostOut:    'Almost no time left. Press − again.',
};

const VERB = {
  buy: 'BUY',
  merge: 'MERGE with',
  contract: 'sign a contract with',
  stake: 'buy a stake in',
  jv: 'start a joint venture with',
};

// The data.js kind label without its "TEAM UP: " prefix, for use inside a ticker sentence ("Waymo + Uber: Contract.").
const kindWord = (data, kind) => String(data.KINDS[kind].label).replace(/^TEAM UP: /, '');

// Old room snapshots have no gate: their ballot was already open.
function drillStage(s) {
  if (s.drillRevealed) return 'released';
  return s.drillOpen === false ? 'intro' : 'open';
}

const DRILL_KEYS = ['acquire', 'merge', 'ally'];
const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];

// ---------- small helpers ----------

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const validDev = (d) => typeof d === 'string' && /^[\w.:-]{1,64}$/.test(d) && !BAD_KEYS.includes(d);
const isBot = (dev) => typeof dev === 'string' && dev.startsWith('bot-');

function dataOf(s) {
  return (s && s.data) || DEFAULT_DATA;
}

function company(data, id) {
  return data.COMPANIES.find((c) => c.id === id) || null;
}

function cname(data, id) {
  const c = company(data, id);
  return c ? c.name : String(id);
}

function fill(text, vars) {
  return text.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : ''));
}

function tierIndex(data, t) {
  const name = isObj(t) ? t.tier : t;
  return data.TIERS.indexOf(name);
}

// a and b may be company objects or tier names.
export function canMerge(a, b, data = DEFAULT_DATA) {
  const i = tierIndex(data, a);
  const j = tierIndex(data, b);
  if (i < 0 || j < 0) return false;
  return Math.abs(i - j) <= 1;
}

// BUY has a direction: the buyer must be at least as big as the company it buys (a startup cannot take over a giant).
export function canBuy(a, b, data = DEFAULT_DATA) {
  const i = tierIndex(data, a);
  const j = tierIndex(data, b);
  if (i < 0 || j < 0) return false;
  return i >= j;
}

// Roles by join order (index i in a team of `size`). See SPEC section 2 and docs/VIEWS.md.
export function rolesFor(size, i) {
  if (size <= 1) return [...ROLE_IDS];
  if (size === 2) return i === 0 ? ['ceo', 'integ'] : ['cfo', 'dd', 'board'];
  if (size === 3) return [['ceo', 'board'], ['cfo', 'integ'], ['dd']][i] || ['dd'];
  if (size === 4) return [['ceo', 'board'], ['cfo'], ['dd'], ['integ']][i] || ['integ'];
  return [ROLE_IDS[Math.min(i, 4)]];
}

function defineData(obj, data) {
  Object.defineProperty(obj, 'data', { value: data, enumerable: false, writable: true, configurable: true });
  return obj;
}

function teamOfCo(s, co) {
  for (const g of Object.keys(s.teams)) if (s.teams[g].co === co) return s.teams[g];
  return null;
}

function teamOfDev(s, dev) {
  const p = s.players[dev];
  return p ? s.teams[p.grp] || null : null;
}

function inDeal(s, co) {
  return s.deals.some((d) => d.a === co || d.b === co);
}

function dealOf(s, co) {
  return s.deals.find((d) => d.a === co || d.b === co) || null;
}

// A late group must still find a company. The Computer keeps one free company for every joined group that has not
// picked yet, plus HOUSE_RESERVE for a group that has not joined (while fewer than CONFIG.maxGroup groups are here).
export const HOUSE_RESERVE = 1;
function freeCount(s) {
  return dataOf(s).COMPANIES.filter((c) => !teamOfCo(s, c.id) && !inDeal(s, c.id)).length;
}
function houseHeld(s) {
  const teams = Object.values(s.teams);
  const noCo = teams.filter((t) => !t.co && t.members.length).length;
  const reserve = teams.length < CONFIG.maxGroup ? HOUSE_RESERVE : 0;
  return freeCount(s) - 1 < noCo + reserve;
}

export function isHouse(state, co) {
  return !teamOfCo(state, co);
}

function isConn(s, dev) {
  const p = s.players[dev];
  return !!p && p.connected !== false;
}

function connectedMembers(s, team) {
  return team.members.filter((d) => isConn(s, d));
}

function isAway(s, dev) {
  const p = s.players[dev];
  return !!p && p.away === true;
}

// The members who hold a seat, in join order: everyone except phones gone longer than CONFIG.awayMs (a ghost
// left by a reopened browser or a closed private tab). Roles and the CEO tie-break go by this list, so a ghost
// never keeps a role. If every member is away, all of them count.
function seatedMembers(s, team) {
  const a = team.members.filter((d) => !isAway(s, d));
  return a.length ? a : team.members.slice();
}

function rolesOfDev(s, dev) {
  const team = teamOfDev(s, dev);
  if (!team) return [];
  const seats = seatedMembers(s, team);
  const i = seats.indexOf(dev);
  return i < 0 ? [] : rolesFor(seats.length, i);
}

// Remove away (ghost) phones: all of them, or only those in group `grp`. Bots are never away.
function purgeAway(s, now, grp) {
  for (const dev of Object.keys(s.players)) {
    const p = s.players[dev];
    if (!p || isBot(dev) || p.away !== true) continue;
    if (grp != null && p.grp !== grp) continue;
    removePlayer(s, dev, now, false);
  }
  resolveBallots(s, now);   // once, after everyone left: a half-done purge never decides a vote
}

// Practice off (SPEC section 8): every bot leaves, with its votes and drill answers.
// The bot votes go first and the ballots are re-tallied only once, at the end: a vote must never pass on bot
// votes, or on a team that is half removed.
function removeBots(s, now) {
  for (const b of s.ballots) for (const d of Object.keys(b.votes)) if (isBot(d)) delete b.votes[d];
  for (const dev of Object.keys(s.drills)) if (isBot(dev)) delete s.drills[dev];
  for (const dev of Object.keys(s.players)) if (isBot(dev)) removePlayer(s, dev, now, false);
  resolveBallots(s, now);
}

function cloneState(s) {
  const c = { ...s };
  c.activity = { ...s.activity };
  c.awards = { ...s.awards };
  c.teams = {};
  for (const g of Object.keys(s.teams)) {
    const t = s.teams[g];
    c.teams[g] = { ...t, members: t.members.slice(), checks: (t.checks || []).slice() };
  }
  c.players = {};
  for (const d of Object.keys(s.players)) c.players[d] = { ...s.players[d] };
  c.offers = s.offers.map((o) => ({ ...o }));
  c.deals = s.deals.map((d) => ({ ...d }));
  c.ballots = s.ballots.map((b) => ({ ...b, votes: { ...b.votes } }));
  c.revealed = s.revealed.slice();
  c.drills = { ...s.drills };
  c.events = s.events.slice();
  c.seen = s.seen.slice();
  c.bots = { ...s.bots };
  return defineData(c, dataOf(s));
}

function emit(s, now, type, fields) {
  if (type === 'propose' || type === 'offer') {
    const grp = fields.grp;
    const key = type === 'propose' ? 'proposals' : 'offers';
    const counts = s.activity[grp] || {};
    s.activity[grp] = { ...counts, [key]: (counts[key] || 0) + 1 };
  }
  s.events.push({ id: s.nextEvent++, ts: now, type, ...fields });
  if (s.events.length > CONFIG.maxEvents) s.events.splice(0, s.events.length - CONFIG.maxEvents);
}

function prune(s) {
  const open = s.ballots.filter((b) => b.status === 'open');
  const done = s.ballots.filter((b) => b.status !== 'open').slice(-CONFIG.keepBallots);
  const keepB = new Set([...open, ...done]);
  s.ballots = s.ballots.filter((b) => keepB.has(b));
  const pend = s.offers.filter((o) => o.status === 'pending');
  const fin = s.offers.filter((o) => o.status !== 'pending').slice(-CONFIG.keepOffers);
  const keepO = new Set([...pend, ...fin]);
  s.offers = s.offers.filter((o) => keepO.has(o));
}

// ---------- creation ----------

const coldStages = ['vote1', 'results1', 'evidence', 'vote2', 'results2', 'comparison', 'hold', 'join'];

const coldVoteMs = { vote1: 120000, vote2: 90000 };

function enterColdStage(cold, stage, now) {
  const next = { ...cold, stage };
  if (coldVoteMs[stage]) next.voteEndsAt = now + coldVoteMs[stage];
  else delete next.voteEndsAt;
  return next;
}

export function createGame(data = DEFAULT_DATA, opts = {}) {
  const s = {
    v: 2,
    gen: opts.gen || 1,
    phase: 'join',
    step: 0,
    activityComplete: true,
    activity: {},
    awards: {},
    dealStartAt: null,
    dealEndsAt: null,
    paused: false,
    pausedLeft: null,
    teams: {},
    players: {},
    offers: [],
    deals: [],
    ballots: [],
    revealed: [],
    drills: {},
    drillOpen: false,
    events: [],
    nextEvent: 1,
    nextOffer: 1,
    nextDeal: 1,
    nextBallot: 1,
    nextAv: 0,
    bots: { on: false, groups: 8, seed: 1, nextAt: null },
    seen: [],
    seq: opts.seq || 0,
    t: 0,
  };
  if (['beverage', 'food-truck'].includes(opts.intro)) {
    s.coldOpen = enterColdStage({ scenario: opts.intro, votes: {} }, 'vote1', opts.now ?? Date.now());
  }
  if (opts.phase && PHASES.includes(opts.phase)) {
    s.phase = opts.phase;
    s.step = STEP_PHASE.indexOf(opts.phase);
  }
  return defineData(s, data);
}

// ---------- validation ----------

export function validateOffer(state, from, to, kind) {
  if (state.phase !== 'deal') return { ok: false, code: 'closedWindow', reason: ERR.closedWindow };
  const r = pairCheck(state, from, to, kind);
  return r.ok ? { ok: true, reason: '' } : { ok: false, code: r.code, reason: fill(ERR[r.code], r.vars) };
}

// manual = the presenter's M panel: it may hand out the Computer's last free companies.
function pairCheck(s, from, to, kind, manual) {
  const data = dataOf(s);
  const A = company(data, from);
  const B = company(data, to);
  if (!A || !B) return { ok: false, code: 'pickCompany' };
  if (!KIND_IDS.includes(kind)) return { ok: false, code: 'pickKind' };
  if (from === to) return { ok: false, code: 'sameCompany' };
  if (inDeal(s, from)) return { ok: false, code: 'haveDeal' };
  if (inDeal(s, to)) return { ok: false, code: 'hasDeal', vars: { name: B.name } };
  if (!manual && !teamOfCo(s, to) && houseHeld(s)) return { ok: false, code: 'houseHeld' };
  if (kind === 'merge' && !canMerge(A, B, data)) {
    return { ok: false, code: 'mergeSize', vars: { alt: canBuy(A, B, data) ? 'BUY or TEAM UP' : 'TEAM UP' } };
  }
  if (kind === 'buy' && !canBuy(A, B, data)) {
    return { ok: false, code: 'buySize', vars: { alt: canMerge(A, B, data) ? 'MERGE or TEAM UP' : 'TEAM UP' } };
  }
  return { ok: true };
}

const E = (code, vars) => ({ err: code, vars });

// ---------- ballots, offers, deals (all mutate the working clone `s`) ----------

function tally(s, b) {
  const team = s.teams[b.grp];
  const conn = team ? connectedMembers(s, team) : [];
  let yes = 0, no = 0;
  for (const d of conn) {
    if (b.votes[d] === true) yes++;
    else if (b.votes[d] === false) no++;
  }
  const ceo = team ? seatedMembers(s, team)[0] : null;
  const ceoYes = !!ceo && isConn(s, ceo) && b.votes[ceo] === true;
  return { total: conn.length, yes, no, ceoYes };
}

// 'pass' | 'fail' | null. Majority of connected members, CEO YES breaks a tie, timeout: YES > NO.
function decide(s, b, timedOut) {
  const { total, yes, no, ceoYes } = tally(s, b);
  if (!timedOut) {
    if (total === 0) return null;
    if (yes * 2 > total) return 'pass';
    if (no * 2 > total) return 'fail';
    if (yes + no === total) return ceoYes ? 'pass' : 'fail';
    return null;
  }
  if (yes > no) return 'pass';
  if (yes === no && yes > 0 && ceoYes) return 'pass';
  return 'fail';
}

function cancelBallot(s, b, now, why) {
  if (b.status !== 'open') return;
  b.status = 'cancelled';
  b.why = why;
  b.resolvedAt = now;
  queueClocks(s, b.grp, now);
  if (b.type === 'propose' && (why === 'taken' || why === 'held')) {
    // the target got a deal (or the Computer is now saving it for a new group) while this team was voting
    emit(s, now, 'voteCancelled', {
      ballot: b.id, grp: b.grp, co: b.co, from: b.from, to: b.to, kind: b.kind, why,
      text: 'Group ' + b.grp + ' vote stopped: ' + cname(dataOf(s), b.to) + (why === 'held' ? ' is saved for a new group.' : ' has a deal.'),
    });
  }
}

function expireOffers(s, now, pred, why) {
  for (const o of s.offers) {
    if (o.status !== 'pending' || (pred && !pred(o))) continue;
    o.status = 'expired';
    o.resolvedAt = now;
    for (const b of s.ballots) if (b.type === 'incoming' && b.offer === o.id) cancelBallot(s, b, now, why || 'expired');
    emit(s, now, 'expired', { offer: o.id, from: o.from, to: o.to, kind: o.kind, grp: o.fromGrp, toGrp: o.toGrp, why: why || 'expired', text: cname(dataOf(s), o.from) + ' offer to ' + cname(dataOf(s), o.to) + ' ran out.' });
  }
}

function makeDeal(s, a, b, kind, now, offerId) {
  const data = dataOf(s);
  const ta = teamOfCo(s, a);
  const tb = teamOfCo(s, b);
  const deal = {
    id: 'd' + s.nextDeal++,
    a, b, kind,
    ga: ta ? ta.grp : null,
    gb: tb ? tb.grp : null,
    house: !ta || !tb,
    at: now,
  };
  deal.inMarket = s.phase === 'deal';
  if (deal.inMarket && Number.isFinite(s.dealStartAt) && now >= s.dealStartAt) deal.closeMs = now - s.dealStartAt;
  if (offerId) deal.offer = offerId;
  // what each side's Due Diligence had checked about the other company (the reveal credits a check it made)
  const known = [];
  if (ta && (ta.checks || []).includes(b)) known.push(b);
  if (tb && (tb.checks || []).includes(a)) known.push(a);
  if (known.length) deal.known = known;
  s.deals.push(deal);
  const sc = scoreDeal(data, deal);
  emit(s, now, 'deal', {
    deal: deal.id, a, b, kind, ga: deal.ga, gb: deal.gb, grp: deal.ga, toGrp: deal.gb, house: deal.house,
    text: cname(data, a) + ' + ' + cname(data, b) + ': ' + kindWord(data, kind) + '.',
  });
  if (sc.blocked) {
    emit(s, now, 'blocked', { deal: deal.id, a, b, kind, ga: deal.ga, gb: deal.gb, grp: deal.ga, toGrp: deal.gb, text: 'Regulators step in: ' + cname(data, a) + ' + ' + cname(data, b) + '.' });
  }
  // everything else that touched either company is over
  const touches = (o) => o.from === a || o.to === a || o.from === b || o.to === b;
  expireOffers(s, now, touches, 'taken');
  for (const bl of s.ballots) {
    if (bl.status === 'open' && bl.type === 'propose' && (bl.co === a || bl.co === b || bl.to === a || bl.to === b)) cancelBallot(s, bl, now, 'taken');
  }
  return deal;
}

// A phone shows one vote at a time, so an offer that arrives while the team still has a vote open waits
// in line: its 15 s start when the votes ahead of it end, not when it is made (else it runs out unseen
// and the sender hears "says no"). queueClocks pulls a waiting offer's clock forward when the line moves.
function openIncoming(s, offer, now) {
  const tb = s.teams[offer.toGrp];
  let start = now;
  for (const b of s.ballots) if (b.status === 'open' && b.grp === tb.grp) start = Math.max(start, b.expiresAt);
  s.ballots.push({
    id: 'b' + s.nextBallot++, type: 'incoming', grp: tb.grp, co: offer.to,
    from: offer.from, to: offer.to, kind: offer.kind, by: null, byRole: null, offer: offer.id,
    votes: {}, at: now, expiresAt: start + CONFIG.voteSeconds * 1000, status: 'open',
  });
}

// A vote of team `grp` ended at `now`: each offer still waiting gets at most 15 s after the votes ahead of it.
function queueClocks(s, grp, now) {
  let prev = now;
  for (const b of s.ballots) {
    if (b.status !== 'open' || b.grp !== grp) continue;
    if (b.type === 'incoming') b.expiresAt = Math.min(b.expiresAt, prev + CONFIG.voteSeconds * 1000);
    prev = Math.max(prev, b.expiresAt);
  }
}

function acceptOffer(s, offer, now) {
  const data = dataOf(s);
  if (inDeal(s, offer.from) || inDeal(s, offer.to)) {
    offer.status = 'expired';
    offer.resolvedAt = now;
    return;
  }
  offer.status = 'accepted';
  offer.resolvedAt = now;
  emit(s, now, 'accepted', {
    offer: offer.id, from: offer.from, to: offer.to, kind: offer.kind, grp: offer.toGrp, toGrp: offer.fromGrp, house: !offer.toGrp,
    text: cname(data, offer.to) + ' says yes to ' + cname(data, offer.from) + '.',
  });
  makeDeal(s, offer.from, offer.to, offer.kind, now, offer.id);
}

function declineOffer(s, offer, now) {
  const data = dataOf(s);
  offer.status = 'declined';
  offer.resolvedAt = now;
  emit(s, now, 'declined', {
    offer: offer.id, from: offer.from, to: offer.to, kind: offer.kind, grp: offer.toGrp, toGrp: offer.fromGrp,
    text: cname(data, offer.to) + ' says no to ' + cname(data, offer.from) + '.',
  });
}

function passProposal(s, b, now) {
  const data = dataOf(s);
  for (const o of s.offers) {
    if (o.status === 'pending' && o.from === b.co) {
      o.status = 'replaced';
      o.resolvedAt = now;
      for (const bl of s.ballots) if (bl.type === 'incoming' && bl.offer === o.id) cancelBallot(s, bl, now, 'replaced');
    }
  }
  const tb = teamOfCo(s, b.to);
  const offer = {
    id: 'o' + s.nextOffer++, from: b.co, to: b.to, kind: b.kind,
    fromGrp: b.grp, toGrp: tb ? tb.grp : null, by: b.by, status: 'pending', at: now,
  };
  s.offers.push(offer);
  emit(s, now, 'offer', {
    offer: offer.id, from: offer.from, to: offer.to, kind: offer.kind, grp: offer.fromGrp, toGrp: offer.toGrp,
    text: cname(data, offer.from) + ' offers to ' + VERB[offer.kind] + ' ' + cname(data, offer.to) + '.',
  });
  if (!tb) acceptOffer(s, offer, now);       // the Computer says yes to the first valid offer
  else openIncoming(s, offer, now);
}

function finishBallot(s, b, decision, now, timedOut) {
  if (b.type === 'propose' && decision === 'pass') {
    const v = pairCheck(s, b.co, b.to, b.kind);
    if (!v.ok) {
      // the target got a deal while the team was voting, or the Computer now keeps it for a group with no company
      cancelBallot(s, b, now, v.code === 'houseHeld' ? 'held' : 'taken');
      return;
    }
  }
  const t = tally(s, b);
  b.status = decision === 'pass' ? 'passed' : 'failed';
  b.resolvedAt = now;
  queueClocks(s, b.grp, now);
  b.result = { yes: t.yes, no: t.no, total: t.total, timeout: !!timedOut };
  emit(s, now, 'voteResult', {
    ballot: b.id, ballotType: b.type, grp: b.grp, co: b.co, from: b.from, to: b.to, kind: b.kind,
    passed: decision === 'pass', yes: t.yes, no: t.no, total: t.total, timeout: !!timedOut,
    text: decision === 'pass'
      ? 'Group ' + b.grp + ' votes YES (' + t.yes + ' to ' + t.no + ').'
      : 'Group ' + b.grp + ' votes NO (' + t.yes + ' yes, ' + t.no + ' no).',
  });
  if (b.type === 'propose') {
    if (decision === 'pass') passProposal(s, b, now);
  } else {
    const offer = s.offers.find((o) => o.id === b.offer);
    if (offer && offer.status === 'pending') {
      if (decision === 'pass') acceptOffer(s, offer, now);
      else declineOffer(s, offer, now);
    }
  }
}

// Resolve every ballot whose result is already decided (majority reached, all connected voted).
function resolveBallots(s, now) {
  for (let guard = 0; guard < 200; guard++) {
    let hit = null;
    let d = null;
    for (const b of s.ballots) {
      if (b.status !== 'open') continue;
      const r = decide(s, b, false);
      if (r) { hit = b; d = r; break; }
    }
    if (!hit) return;
    finishBallot(s, hit, d, now, false);
  }
}

function releaseCompany(s, team, now) {
  const co = team.co;
  if (!co) return;
  team.co = null;
  expireOffers(s, now, (o) => o.from === co || o.to === co, 'released');
  for (const b of s.ballots) if (b.status === 'open' && (b.co === co || b.to === co || b.from === co)) cancelBallot(s, b, now, 'released');
}

// resolve=false: the caller removes several players and re-tallies once at the end (removeBots, clearGroup).
function removePlayer(s, dev, now, resolve = true) {
  const p = s.players[dev];
  if (!p) return;
  const team = s.teams[p.grp];
  delete s.players[dev];
  if (!team) return;
  const i = team.members.indexOf(dev);
  if (i >= 0) team.members.splice(i, 1);
  if (!team.members.length && !(team.co && inDeal(s, team.co))) {
    // nobody left and no deal to keep: free the company and drop the team
    releaseCompany(s, team, now);
    delete s.teams[team.grp];
  }
  if (resolve) resolveBallots(s, now);
}

function addPlayer(s, dev, grp, now) {
  let team = s.teams[grp];
  if (!team) team = s.teams[grp] = { grp, co: null, members: [], checks: [] };
  s.players[dev] = { dev, grp, av: s.nextAv++ % 12, connected: true, at: now };
  team.members.push(dev);
  const seats = seatedMembers(s, team);
  const size = seats.length;
  emit(s, now, 'join', {
    grp, av: s.players[dev].av, role: rolesFor(size, Math.max(0, seats.indexOf(dev)))[0], size,
    text: 'A player joined Group ' + grp + '.',
  });
}

function phaseChange(s, phase, now) {
  // Upgrade pre-gate rooms at their first drill. Preserve a legacy ballot already in progress,
  // including an empty one when its presenter steps back and returns.
  if (s.drillOpen === undefined) {
    if (s.phase === 'drill' || s.phase === 'wrap') s.drillOpen = true;
    else if (phase === 'drill') s.drillOpen = !!s.drillRevealed || Object.keys(s.drills).length > 0;
  }
  if (s.phase === 'deal' && phase !== 'deal') {
    for (const b of s.ballots) cancelBallot(s, b, now, 'window');
    expireOffers(s, now, null, 'window');
  }
  s.phase = phase;
  if (phase === 'deal') {
    s.dealStartAt = now;
    s.dealEndsAt = now + CONFIG.dealSeconds * 1000;
  } else {
    s.dealEndsAt = null;
  }
  s.paused = false;
  s.pausedLeft = null;
  if (phase === 'reveal') s.revealed = [];
  if (STEP_PHASE[s.step] !== phase) s.step = STEP_PHASE.indexOf(phase);
  emit(s, now, 'phase', { phase, step: s.step, text: 'Now: ' + phase + '.' });
}

// ---------- phases and time ----------

export function setPhase(state, phase, now) {
  if (state.coldOpen || !PHASES.includes(phase) || state.phase === phase) return state;
  const s = cloneState(state);
  const at = Number.isFinite(now) ? now : state.t;
  phaseChange(s, phase, at);
  s.t = at;
  s.seq += 1;
  return s;
}

function runTimers(s, now) {
  for (let guard = 0; guard < 500; guard++) {
    let nb = null;
    for (const b of s.ballots) {
      if (b.status === 'open' && b.expiresAt <= now && (!nb || b.expiresAt < nb.expiresAt)) nb = b;
    }
    const endAt = s.phase === 'deal' && !s.paused && s.dealEndsAt != null && s.dealEndsAt <= now ? s.dealEndsAt : null;
    if (!nb && endAt == null) return;
    if (nb && (endAt == null || nb.expiresAt <= endAt)) {
      finishBallot(s, nb, decide(s, nb, true), nb.expiresAt, true);
      resolveBallots(s, nb.expiresAt);
    } else {
      phaseChange(s, 'reveal', endAt);
    }
  }
}

// Practice bot teammates in a group with a human (worker/botfill.js, ids bot-<grp>-h<n>). Humans take the seats
// first, in join order, so a human who joins after the bots still gets the CFO seat and the rest. A bot teammate
// that sits ahead of a seated human leaves (the bot that joins next sits at the end), and bot teammates fill only
// the seats left up to the five roles (2 or 3 at most). Never while the team votes (that would change the count).
export const isBotMate = (d) => typeof d === 'string' && /^bot-\d+-h\d+$/.test(d);
export function botMatesWanted(state, t) {
  const humans = seatedMembers(state, t).filter((d) => !isBot(d)).length;
  return Math.max(0, Math.min(2 + (t.grp % 2), ROLE_IDS.length - humans));
}
export function botMatesToDrop(state, t) {
  if (state.ballots.some((b) => b.status === 'open' && b.grp === t.grp)) return [];
  const seats = seatedMembers(state, t);
  let last = -1;
  seats.forEach((d, i) => { if (!isBot(d)) last = i; });
  const mates = t.members.filter(isBotMate);
  const drop = mates.filter((d) => { const i = seats.indexOf(d); return i >= 0 && i < last; });
  const keep = mates.filter((d) => !drop.includes(d));
  const over = keep.length - botMatesWanted(state, t);
  if (over > 0) drop.push(...keep.slice(-over));
  return drop;
}

// Do the practice bots have anything left to do right now? Only then does the room wake for them (every
// CONFIG.botEveryMs); a finished or forgotten practice room must not keep its Durable Object busy.
export function botsBusy(state, lateToo = false) {
  if (!state.bots || !state.bots.on) return false;
  if (state.phase === 'deal') {
    // a bot still to arrive, a bot group with no company or no deal yet, or a vote a bot can still cast
    if (botsBusy({ ...state, phase: 'join' }, true)) return true;
    for (const t of Object.values(state.teams)) {
      if (!t.members.some(isBot)) continue;
      if (!t.co || !inDeal(state, t.co)) return true;
      if (state.ballots.some((b) => b.status === 'open' && b.grp === t.grp)) return true;
    }
    return false;
  }
  if (state.phase === 'join') {
    for (const g of botPlan(state)) {
      if (g.late && !lateToo) continue;
      const team = state.teams[g.grp];
      if (!team || !team.co) return true;
      for (let i = 0; i < g.size; i++) if (!state.players[botDev(g.grp, i)]) return true;
    }
    // bot teammates for human groups (worker/botfill.js: 2 or 3 per group, at most 6 members, none after a deal)
    for (const t of Object.values(state.teams)) {
      if (!t.members.some((d) => !isBot(d)) || (t.co && inDeal(state, t.co))) continue;
      if (t.members.filter(isBot).length < botMatesWanted(state, t) && t.members.length < 6) return true;
      if (botMatesToDrop(state, t).length) return true;
    }
    return false;
  }
  if (state.phase === 'drill') return drillStage(state) === 'open' && Object.keys(state.players).some((d) => isBot(d) && !state.drills[d]);
  return false;
}

// Is a bot step due at `now`? opts.bots === false: the room put its bots to sleep (nobody has been there for a while).
export function botsDue(state, now, opts) {
  if (opts && opts.bots === false) return false;
  return !!state.bots && state.bots.on && state.bots.nextAt != null && now >= state.bots.nextAt && botsBusy(state);
}

export function tick(state, now, opts) {
  if (state.ended) return state;
  if (typeof now !== 'number' || !Number.isFinite(now)) return state;
  const cold = state.coldOpen;
  if (cold && coldVoteMs[cold.stage]) {
    const legacy = !Number.isFinite(cold.voteEndsAt);
    if (legacy || now >= cold.voteEndsAt) {
      const stage = legacy ? cold.stage : cold.stage === 'vote1' ? 'results1' : 'results2';
      state = { ...state, coldOpen: enterColdStage(cold, stage, now), t: now, seq: state.seq + 1 };
    }
  }
  const windowDue = state.phase === 'deal' && !state.paused && state.dealEndsAt != null && now >= state.dealEndsAt;
  const ballotDue = state.ballots.some((b) => b.status === 'open' && now >= b.expiresAt);
  const botDue = botsDue(state, now, opts);
  const awayDue = Object.keys(state.players).some((d) => { const at = awayAt(state.players[d]); return at !== null && now >= at; });
  if (!windowDue && !ballotDue && !botDue && !awayDue) return state;
  const s = cloneState(state);
  if (windowDue || ballotDue) {
    runTimers(s, now);
    s.t = now;
    s.seq += 1;
  }
  if (awayDue) {
    // phones gone too long give up their seat: roles move to the phones that are here
    for (const d of Object.keys(s.players)) {
      const at = awayAt(s.players[d]);
      if (at !== null && now >= at) s.players[d].away = true;
    }
    resolveBallots(s, now);
    s.t = now;
    s.seq += 1;
  }
  if (s.bots.on && (botDue || (s.bots.nextAt == null && !(opts && opts.bots === false)))) s.bots.nextAt = now + CONFIG.botEveryMs;
  prune(s);
  return s;
}

// When a disconnected phone gives up its seat (null: connected, already away, or no time known).
function awayAt(p) {
  if (!p || p.connected !== false || p.away === true || !Number.isFinite(p.offAt)) return null;
  return p.offAt + CONFIG.awayMs;
}

// Next timestamp (ms) the room must wake for: vote timeout, window end, bots, a phone going away. null = nothing pending.
// Bots count only while they have something to do (botsBusy), and not at all with opts.bots === false.
export function nextAlarm(state, opts) {
  if (state.ended) return null;
  let at = null;
  const min = (x) => { if (Number.isFinite(x) && (at === null || x < at)) at = x; };
  if (coldVoteMs[state.coldOpen?.stage]) min(state.coldOpen.voteEndsAt);
  for (const b of state.ballots) if (b.status === 'open') min(b.expiresAt);
  for (const d of Object.keys(state.players)) min(awayAt(state.players[d]));
  if (state.phase === 'deal' && !state.paused && state.dealEndsAt != null) min(state.dealEndsAt);
  if (state.bots.on && !(opts && opts.bots === false) && botsBusy(state)) min(state.bots.nextAt);
  return at;
}

// ---------- applying messages ----------

function applyPlayer(s, msg, now) {
  const data = dataOf(s);
  const dev = msg.dev;
  if (!validDev(dev)) return E('bad');
  if (s.coldOpen) {
    const cold = s.coldOpen;
    if (msg.t !== 'coldOpenVote' || ![1, 2].includes(msg.round) || cold.stage !== 'vote' + msg.round) return E('closed');
    if (!['buy', 'merge', 'team'].includes(msg.choice)) return E('bad');
    const previous = Object.hasOwn(cold.votes, dev) ? cold.votes[dev] : null;
    if (!previous && Object.keys(cold.votes).length >= CONFIG.maxPlayers) return E('full');
    if (previous?.[msg.round] === msg.choice) return 'noop';
    s.coldOpen = { ...cold, votes: { ...cold.votes, [dev]: { ...previous, [msg.round]: msg.choice } } };
    return true;
  }
  switch (msg.t) {
    case 'join': {
      if (s.phase !== 'join' && s.phase !== 'deal') return E('closed');
      const g = msg.grp;
      if (!Number.isInteger(g) || g < 1 || g > CONFIG.maxGroup) return E('badGroup');
      const p = s.players[dev];
      if (p && p.grp === g) return 'noop';
      // ghosts (away phones) never block a real join: a full room or group drops its away phones first
      if (!p && Object.keys(s.players).length >= CONFIG.maxPlayers) purgeAway(s, now, null);
      if (!p && Object.keys(s.players).length >= CONFIG.maxPlayers) return E('full');
      if (s.teams[g] && s.teams[g].members.length >= CONFIG.maxTeam) purgeAway(s, now, g);
      // practice: a full group makes room for a human by sending its newest bot teammate away (not mid-vote)
      if (s.teams[g] && s.teams[g].members.length >= CONFIG.maxTeam && !isBot(dev)
        && !s.ballots.some((b) => b.status === 'open' && b.grp === g)) {
        const mate = s.teams[g].members.slice().reverse().find(isBotMate);
        if (mate) removePlayer(s, mate, now);
      }
      const team = s.teams[g];
      if (team && team.members.length >= CONFIG.maxTeam) return E('teamFull');
      if (p) {
        const old = s.teams[p.grp];
        if (old && old.co && inDeal(s, old.co)) return E('haveDeal');
        // a move out of a group with a vote still open would change that vote's count (the phone hides the button)
        if (s.ballots.some((b) => b.status === 'open' && b.grp === p.grp)) return E('votingNow');
        removePlayer(s, dev, now);
      }
      addPlayer(s, dev, g, now);
      return true;
    }
    case 'leave': {
      if (!s.players[dev]) return 'noop';
      const grp = s.players[dev].grp;
      // same rule as a move in 'join': leaving mid-vote would change that vote's count
      if (s.ballots.some((b) => b.status === 'open' && b.grp === grp)) return E('votingNow');
      removePlayer(s, dev, now);
      emit(s, now, 'leave', { grp, text: 'A player left Group ' + grp + '.' });
      return true;
    }
    case 'claim': {
      if (s.phase !== 'join' && s.phase !== 'deal') return E('closed');
      const team = teamOfDev(s, dev);
      if (!team) return E('joinFirst');
      const c = company(data, msg.co);
      if (!c) return E('pickCompany');
      if (team.co === c.id) return 'noop';
      if (team.co) return E('alreadyPicked');
      const owner = teamOfCo(s, c.id);
      if (owner) return E('taken', { n: owner.grp });
      if (inDeal(s, c.id)) return E('hasDeal', { name: c.name });
      team.co = c.id;
      emit(s, now, 'claim', { grp: team.grp, co: c.id, text: 'Group ' + team.grp + ' picked ' + c.name + '.' });
      return true;
    }
    case 'propose': {
      if (s.phase !== 'deal') return E('closedWindow');
      const team = teamOfDev(s, dev);
      if (!team) return E('joinFirst');
      if (!team.co) return E('noCompany');
      if (inDeal(s, team.co)) return E('haveDeal');
      // one vote at a time: no new proposal while the team votes on its own proposal OR an incoming offer
      // (else a player who already voted could start a 15 s clock the others would not see until the offer ends)
      if (s.ballots.some((b) => b.status === 'open' && b.grp === team.grp)) return E('votingNow');
      const v = pairCheck(s, team.co, msg.to, msg.kind);
      if (!v.ok) return E(v.code, v.vars);
      const role = rolesOfDev(s, dev)[0];
      const b = {
        id: 'b' + s.nextBallot++, type: 'propose', grp: team.grp, co: team.co,
        from: team.co, to: msg.to, kind: msg.kind, by: dev, byRole: role, offer: null,
        votes: { [dev]: true }, at: now, expiresAt: now + CONFIG.voteSeconds * 1000, status: 'open',
      };
      s.ballots.push(b);
      emit(s, now, 'propose', {
        ballot: b.id, grp: team.grp, co: team.co, to: msg.to, kind: msg.kind, role,
        text: cname(data, team.co) + ' wants to ' + VERB[msg.kind] + ' ' + cname(data, msg.to) + '. Team is voting.',
      });
      resolveBallots(s, now);
      return true;
    }
    case 'vote': {
      const team = teamOfDev(s, dev);
      if (!team) return E('joinFirst');
      let yes;
      if (typeof msg.yes === 'boolean') yes = msg.yes;
      else if (msg.vote === 'yes' || msg.vote === 'no') yes = msg.vote === 'yes';
      else return E('bad');
      const mine = s.ballots.filter((b) => b.status === 'open' && b.grp === team.grp);
      let b = null;
      if (msg.ballot !== undefined) b = mine.find((x) => x.id === msg.ballot) || null;
      else b = mine.find((x) => x.votes[dev] === undefined) || mine[0] || null;
      if (!b) return E('noVote');
      b.votes[dev] = yes;
      emit(s, now, 'vote', {
        ballot: b.id, ballotType: b.type, grp: team.grp, co: b.co, yes, role: rolesOfDev(s, dev)[0],
        text: 'A ' + (yes ? 'YES' : 'NO') + ' from Group ' + team.grp + '.',
      });
      resolveBallots(s, now);
      return true;
    }
    case 'investigate': {
      if (s.phase !== 'deal') return E('closedWindow');
      const team = teamOfDev(s, dev);
      if (!team) return E('joinFirst');
      if (!rolesOfDev(s, dev).includes('dd')) return E('notDD');
      const c = company(data, msg.co);
      if (!c) return E('pickCompany');
      if (c.id === team.co) return E('ownCompany');
      // the checks belong to the team, so a role shift never loses what was found or gives 2 more
      const list = team.checks || [];
      if (list.includes(c.id)) return 'noop';
      if (list.length >= CONFIG.investigations) return E('noChecks');
      team.checks = [...list, c.id];
      emit(s, now, 'investigate', { grp: team.grp, co: team.co, target: c.id, text: 'Group ' + team.grp + ' is checking ' + c.name + '.' });
      return true;
    }
    case 'drill': {
      // the drill is open on the drill and wrap screens only, for any phone (late arrivals too), up to maxPlayers
      if (drillStage(s) !== 'open' || (s.phase !== 'drill' && s.phase !== 'wrap')) return E('closed');
      if (!s.drills[dev] && Object.keys(s.drills).length >= CONFIG.maxPlayers) return E('full');
      if (!isObj(msg.picks) || !DRILL_KEYS.includes(msg.final)) return E('badDrill');
      const picks = {};
      for (const k of DRILL_KEYS) {
        const p = msg.picks[k];
        if (!isObj(p) || !Number.isInteger(p.pro) || p.pro < 0 || p.pro > 3 || !Number.isInteger(p.con) || p.con < 0 || p.con > 3) return E('badDrill');
        picks[k] = { pro: p.pro, con: p.con };
      }
      s.drills[dev] = { picks, final: msg.final, at: now };
      return true;
    }
    default:
      return E('bad');
  }
}

const bonusReasons = ['discussion', 'negotiation', 'teamwork', 'diligence'];

function applyAdmin(s, msg, now) {
  if (msg.op === 'coldVoteTime') {
    if (![1, 2].includes(msg.round) || ![-30, 30].includes(msg.seconds)) return E('bad');
    const cold = s.coldOpen;
    if (cold?.stage !== 'vote' + msg.round) return E('closed');
    const voteEndsAt = cold.voteEndsAt + msg.seconds * 1000;
    s.coldOpen = voteEndsAt <= now
      ? enterColdStage(cold, 'results' + msg.round, now)
      : { ...cold, voteEndsAt };
    return true;
  }
  if (msg.op === 'coldOpenStage') {
    const cold = s.coldOpen;
    if (!cold) return msg.stage === 'join' ? 'noop' : E('closed');
    if (cold.stage === msg.stage) return 'noop';
    if (msg.stage === 'join') delete s.coldOpen;
    else if (msg.stage === coldStages[coldStages.indexOf(cold.stage) + 1]) s.coldOpen = enterColdStage(cold, msg.stage, now);
    else return E('closed');
    return true;
  }
  if (s.coldOpen && msg.op !== 'end') return E('closed');
  const data = dataOf(s);
  switch (msg.op) {
    case 'awardBonus': {
      if (s.phase !== 'reveal') return E('closed');
      if (!Number.isInteger(msg.grp) || !bonusReasons.includes(msg.reason) || typeof msg.on !== 'boolean') return E('bad');
      if (!s.teams[msg.grp] && !s.deals.some(d => d.ga === msg.grp || d.gb === msg.grp)) return E('bad');
      const awards = s.awards[msg.grp] || [];
      if (awards.includes(msg.reason) === msg.on) return 'noop';
      s.awards[msg.grp] = msg.on ? [...awards, msg.reason] : awards.filter(reason => reason !== msg.reason);
      return true;
    }
    case 'drillOpen':
      if (s.phase !== 'drill' || s.drillRevealed) return E('closed');
      if (drillStage(s) === 'open') return 'noop';
      s.drillOpen = true;
      return true;
    case 'drillReveal':
      if (drillStage(s) === 'intro') return E('closed');
      if (s.phase !== 'drill' && s.phase !== 'wrap') return E('closed');
      if (s.drillRevealed) return 'noop';
      s.drillRevealed = true;
      return true;
    case 'end':
      s.ended = true;
      return true;
    case 'phase':
      if (!PHASES.includes(msg.phase)) return E('bad');
      if (s.phase === msg.phase) return 'noop';
      phaseChange(s, msg.phase, now);
      return true;
    case 'step': {
      if (!Number.isInteger(msg.step) || msg.step < 0 || msg.step >= STEP_PHASE.length) return E('bad');
      // A two-phone run starts as an ordinary class. After both leaders pick, Next can fill the
      // empty groups. Check the live seats here too in case a third person joined after the render.
      if (msg.rehearsalFill === true && s.step === 0 && [1, 2].includes(msg.step) && !s.bots.on && !s.bots.rehearsal) {
        const humans = Object.keys(s.players).filter((dev) => !isBot(dev) && !isAway(s, dev));
        if (humans.length === 2 && humans.every((dev) => isConn(s, dev) && teamOfDev(s, dev)?.co)
          && s.players[humans[0]].grp !== s.players[humans[1]].grp) {
          s.bots.rehearsal = true;
          applyAdmin(s, { op: 'bots', on: true, groups: CONFIG.maxGroup }, now);
          // Seat one bot leader and pick a company for each empty group immediately. The normal runner
          // fills the rest of the bot seats and plays their votes, offers and drill.
          const free = data.COMPANIES.map((c) => c.id).filter((id) => !teamOfCo(s, id) && !inDeal(s, id));
          const rng = makeRng(now);
          for (const group of botPlan(s)) {
            const dev = botDev(group.grp, 0);
            const co = free.splice(Math.floor(rng() * free.length), 1)[0];
            if (!co) break;
            applyPlayer(s, { t: 'join', grp: group.grp, dev }, now);
            applyPlayer(s, { t: 'claim', co, dev }, now);
          }
        }
      }
      s.step = msg.step;
      const ph = STEP_PHASE[msg.step];
      if (s.phase !== ph) phaseChange(s, ph, now);
      s.step = msg.step;
      return true;
    }
    case 'addTime': {
      if (s.phase !== 'deal' || !Number.isFinite(msg.seconds)) return E('closedWindow');
      const ms = Math.max(-600000, Math.min(600000, msg.seconds * 1000));
      // an unconfirmed cut (the presenter sends confirm: true only on its second press) that would leave 5 s or less
      // is refused: a late retry or a page that saw an old clock must not end the window by accident
      if (ms < 0 && msg.confirm !== true) {
        const left = s.paused ? s.pausedLeft : s.dealEndsAt - now;
        if (left + ms <= 5000) return E('almostOut');
      }
      if (s.paused) s.pausedLeft = Math.max(0, s.pausedLeft + ms);
      else s.dealEndsAt = Math.max(now, s.dealEndsAt + ms);
      emit(s, now, 'clock', { delta: msg.seconds, text: (msg.seconds >= 0 ? '+' : '') + msg.seconds + ' seconds.' });
      return true;
    }
    case 'pause':
    case 'resume':
    case 'togglePause': {
      if (s.phase !== 'deal') return E('closedWindow');
      const want = msg.op === 'togglePause' ? !s.paused : msg.op === 'pause';
      if (want === s.paused) return 'noop';
      if (want) {
        s.paused = true;
        s.pausedLeft = Math.max(0, s.dealEndsAt - now);
      } else {
        s.paused = false;
        s.dealEndsAt = now + s.pausedLeft;
        s.pausedLeft = null;
      }
      emit(s, now, 'clock', { paused: s.paused, text: s.paused ? 'Clock paused.' : 'Clock running.' });
      return true;
    }
    case 'deal':
    case 'offer': {
      // manual deal entry (M panel). Same pair rules as players, any phase.
      const v = pairCheck(s, msg.from, msg.to, msg.kind, true);
      if (!v.ok) return E(v.code, v.vars);
      makeDeal(s, msg.from, msg.to, msg.kind, now, null);
      return true;
    }
    case 'cancelDeal': {
      const i = s.deals.findIndex((d) => d.id === msg.deal);
      if (i < 0) return E('noDeal');
      const [d] = s.deals.splice(i, 1);
      s.revealed = s.revealed.filter((x) => x !== d.id);
      for (const o of s.offers) if (o.id === d.offer) { o.status = 'cancelled'; o.resolvedAt = now; }
      emit(s, now, 'dealCancelled', { deal: d.id, a: d.a, b: d.b, text: cname(data, d.a) + ' + ' + cname(data, d.b) + ' undone.' });
      return true;
    }
    case 'accept': {
      const o = s.offers.find((x) => x.id === msg.offer);
      if (!o || o.status !== 'pending') return E('noOffer');
      for (const b of s.ballots) if (b.type === 'incoming' && b.offer === o.id) cancelBallot(s, b, now, 'admin');
      acceptOffer(s, o, now);
      return true;
    }
    case 'claim': {
      // give a company to a group by hand (phones or not)
      const g = msg.grp;
      if (!Number.isInteger(g) || g < 1 || g > CONFIG.maxGroup) return E('badGroup');
      const c = company(data, msg.co);
      if (!c) return E('pickCompany');
      const owner = teamOfCo(s, c.id);
      if (owner) return owner.grp === g ? 'noop' : E('taken', { n: owner.grp });
      if (inDeal(s, c.id)) return E('hasDeal', { name: c.name });
      let team = s.teams[g];
      // one deal per group: a group that already made a deal keeps its company
      if (team && team.co && inDeal(s, team.co)) return E('groupHasDeal', { n: g });
      if (!team) team = s.teams[g] = { grp: g, co: null, members: [], checks: [] };
      if (team.co) releaseCompany(s, team, now);
      team.co = c.id;
      emit(s, now, 'claim', { grp: g, co: c.id, text: 'Group ' + g + ' picked ' + c.name + '.' });
      return true;
    }
    case 'unclaim': {
      const t = teamOfCo(s, msg.co);
      if (!t || inDeal(s, msg.co)) return E('noCompany');
      releaseCompany(s, t, now);
      if (!t.members.length) delete s.teams[t.grp];
      emit(s, now, 'unclaim', { grp: t.grp, co: msg.co, text: 'Group ' + t.grp + ' let go of ' + cname(data, msg.co) + '.' });
      return true;
    }
    case 'kick': {
      // the player to remove is `target`: msg.dev is always the presenter's own connection (the room sets it)
      if (!validDev(msg.target) || isBot(msg.target) || !s.players[msg.target]) return E('noPlayer');
      removePlayer(s, msg.target, now);
      return true;
    }
    case 'purgeAway': {
      // presenter: drop every phone that has been gone longer than CONFIG.awayMs (all groups, or msg.grp)
      const before = Object.keys(s.players).length;
      purgeAway(s, now, Number.isInteger(msg.grp) ? msg.grp : null);
      const n = before - Object.keys(s.players).length;
      if (!n) return 'noop';
      emit(s, now, 'purge', { n, text: n + ' offline ' + (n === 1 ? 'player' : 'players') + ' removed.' });
      return true;
    }
    case 'clearGroup': {
      // presenter: empty one group (every phone and bot in it). A deal it already made stays.
      const g = msg.grp;
      if (!Number.isInteger(g) || !s.teams[g]) return E('badGroup');
      const team = s.teams[g];
      const devs = team.members.slice();
      // stop the group's votes and open offers first, then remove everyone, then re-tally once: a vote must not
      // pass on whoever is left halfway through
      for (const b of s.ballots) if (b.status === 'open' && b.grp === g) cancelBallot(s, b, now, 'admin');
      if (team.co && !inDeal(s, team.co)) expireOffers(s, now, (o) => o.from === team.co || o.to === team.co, 'released');
      for (const d of devs) removePlayer(s, d, now, false);
      resolveBallots(s, now);
      emit(s, now, 'clearGroup', { grp: g, n: devs.length, text: 'Group ' + g + ' was cleared.' });
      return true;
    }
    case 'reveal': {
      if (msg.deal === 'all') {
        for (const d of s.deals) if (!s.revealed.includes(d.id)) s.revealed.push(d.id);
      } else {
        if (!s.deals.some((d) => d.id === msg.deal)) return E('noDeal');
        if (s.revealed.includes(msg.deal)) return 'noop';
        s.revealed.push(msg.deal);
      }
      emit(s, now, 'reveal', { deal: msg.deal, text: 'Reveal.' });
      return true;
    }
    case 'bots': {
      const on = msg.on === undefined ? !s.bots.on : !!msg.on;
      const was = s.bots.on;
      s.bots.on = on;
      if (was && !on) removeBots(s, now);
      if (Number.isInteger(msg.groups)) s.bots.groups = Math.max(0, Math.min(CONFIG.maxGroup, msg.groups));
      if (Number.isFinite(msg.seed)) s.bots.seed = msg.seed | 0;
      else if (on && !s.bots.seed) s.bots.seed = 1;
      s.bots.nextAt = on ? now + 500 : null;
      emit(s, now, 'bots', { on, groups: s.bots.groups, text: on ? 'Bots joined the room.' : 'Bots left the room.' });
      return true;
    }
    default:
      return E('bad');
  }
}

// ---------- message order (a late retry never undoes a newer choice) ----------
// shared/client.js stamps every message with its page's id (`cid`) and a counter (`cn`) that only goes up. A
// message whose first copy was lost can arrive by its retry up to ~26 s later, after the same phone or projector
// already sent a newer one. For messages that SET something (the step, the group, a vote, practice on or off,
// the pause, a drill answer, a proposal) the older one must not win: it is answered ok with code 'stale' and
// changes nothing. Messages that ADD something (+30 s, a reveal, a check) are never refused this way.
const ORDER_KEYS = 400;     // remembered (device, kind) pairs
const ORDER_CIDS = 4;       // page ids remembered per pair (two projector tabs share one device id)
function orderClass(msg) {
  if (msg.t === 'admin') {
    if (msg.op === 'step' || msg.op === 'phase') return 'step';
    if (msg.op === 'awardBonus' && Number.isInteger(msg.grp) && bonusReasons.includes(msg.reason)) return 'award:' + msg.grp + ':' + msg.reason;
    if (msg.op === 'bots') return 'bots';
    if (msg.op === 'pause' || msg.op === 'resume' || msg.op === 'togglePause') return 'pause';
    return null;
  }
  if (msg.t === 'join' || msg.t === 'leave') return 'seat';
  if (msg.t === 'coldOpenVote' && [1, 2].includes(msg.round)) return 'coldVote' + msg.round;
  if (msg.t === 'propose') return 'propose';
  if (msg.t === 'drill') return 'drill';
  if (msg.t === 'vote') return typeof msg.ballot === 'string' && msg.ballot.length <= 16 ? 'vote:' + msg.ballot : 'vote';
  return null;
}
// { key, cid, cn } for a message that carries a valid order stamp and is of a kind that sets something, else null
function orderOf(msg) {
  if (typeof msg.cid !== 'string' || !/^[\w-]{1,16}$/.test(msg.cid) || BAD_KEYS.includes(msg.cid)) return null;
  if (!Number.isSafeInteger(msg.cn) || msg.cn < 0) return null;
  if (!validDev(msg.dev)) return null;
  const cls = orderClass(msg);
  return cls ? { key: msg.dev + '|' + cls, cid: msg.cid, cn: msg.cn } : null;
}
function orderStale(s, o) {
  const m = s.order && Object.prototype.hasOwnProperty.call(s.order, o.key) ? s.order[o.key] : null;
  return !!m && Object.prototype.hasOwnProperty.call(m, o.cid) && o.cn <= m[o.cid];
}
function orderNote(s, o) {
  const all = { ...(s.order || {}) };
  const m = { ...(all[o.key] || {}) };
  delete m[o.cid];
  m[o.cid] = o.cn;
  const cids = Object.keys(m);
  for (let i = 0; i < cids.length - ORDER_CIDS; i++) delete m[cids[i]];
  delete all[o.key];
  all[o.key] = m;   // newest last
  const keys = Object.keys(all);
  for (let i = 0; i < keys.length - ORDER_KEYS; i++) delete all[keys[i]];
  s.order = all;
}

// handle(): the full result, with a reason a phone can show. reduce(): just the next state.
export function handle(state, msg, now) {
  const base = tick(state, now);
  const stay = (ok, code, vars) => ({
    state: base, ok, code: code || null, reason: code ? fill(ERR[code] || ERR.bad, vars) : '',
  });
  if (!isObj(msg) || typeof msg.t !== 'string') return stay(false, 'bad');
  if (base.ended) return msg.t === 'admin' && msg.op === 'end' ? stay(true) : stay(false, 'closed');
  const at = Number.isFinite(now) ? now : base.t;
  if (msg.t === 'admin' && msg.op === 'reset') {
    if (base.coldOpen) return stay(false, 'closed');
    // the one admin op that replaces the whole game (generation and seq keep counting so clients redraw)
    const f = createGame(dataOf(base), { gen: base.gen + 1, seq: base.seq + 1 });
    f.t = at;
    return { state: f, ok: true, code: null, reason: '' };
  }
  if (msg.id !== undefined && msg.id !== null) {
    if (typeof msg.id !== 'string' && typeof msg.id !== 'number') return stay(false, 'bad');
    if (typeof msg.id === 'string' && msg.id.length > CONFIG.maxIdLength) return stay(false, 'bad');
    if (base.seen.includes(msg.id)) return stay(true);   // duplicate: already applied
  }
  const ord = orderOf(msg);
  if (ord && orderStale(base, ord)) return { state: base, ok: true, code: 'stale', reason: '' };   // a newer one won
  const s = cloneState(base);
  let r;
  try {
    if (msg.t === 'admin') r = typeof msg.op === 'string' ? applyAdmin(s, msg, at) : E('bad');
    else r = applyPlayer(s, msg, at);
  } catch (e) {
    return stay(false, 'bad');   // never crash on bad input
  }
  if (r === 'noop') {
    // nothing to change, but it is still the newest choice: an older one arriving late must not win either
    // (in group 4, tap 3, think again, tap 4: the late "3" stays refused). Views do not change, so seq stays.
    if (!ord) return stay(true);
    const n = defineData({ ...base }, dataOf(base));
    orderNote(n, ord);
    return { state: n, ok: true, code: null, reason: '' };
  }
  if (r && r.err) return stay(false, r.err, r.vars);
  if (!r) return stay(false, 'bad');
  if (msg.id !== undefined && msg.id !== null) {
    s.seen.push(msg.id);
    if (s.seen.length > CONFIG.seenMax) s.seen.splice(0, s.seen.length - CONFIG.seenMax);
  }
  if (ord) orderNote(s, ord);
  s.t = at;
  s.seq += 1;
  prune(s);
  return { state: s, ok: true, code: null, reason: '' };
}

export function reduce(state, msg, now) {
  return handle(state, msg, now).state;
}

// A device opened or closed its connection (socket, or no poll for 30 s). Majorities count connected members only.
export function setConnected(state, dev, connected, now) {
  const p = state && state.players ? state.players[dev] : null;
  if (!p || isBot(dev)) return state;
  return applyConnected(state, [[dev, !!connected]], now);
}

// The room's batch form: every human player is connected exactly when `live` (a Set of device ids) has it.
// Votes are decided once, on the final picture: a batch of drops is never tallied half applied, and a vote is
// never settled by the first phone back after a Wi-Fi blip (a reconnect only adds voters; the next vote or the
// 15 s timeout decides). Timers that are already due (a vote timeout, the end of the deal window) run first,
// so a connection change can never settle a vote into a deal after the window closed.
export function setConnectedMany(state, live, now) {
  if (!state || state.ended || !state.players) return state;
  const has = live instanceof Set ? (d) => live.has(d) : (d) => !!(live && live[d]);
  const flips = [];
  for (const dev of Object.keys(state.players)) {
    if (isBot(dev)) continue;
    flips.push([dev, has(dev)]);
  }
  return applyConnected(state, flips, now);
}

function applyConnected(state, flips, now) {
  const changes = flips.filter(([dev, on]) => {
    const p = state.players[dev];
    return p && !isBot(dev) && (p.connected !== false) !== on;
  });
  if (!changes.length) return state;
  const s = cloneState(state);
  const at = Number.isFinite(now) ? now : state.t;
  if (Number.isFinite(now)) runTimers(s, now);   // a vote or window already due ends first, on the old picture
  let dropped = false;
  for (const [dev, on] of changes) {
    const pl = s.players[dev];
    if (!pl) continue;
    pl.connected = on;
    if (on) { delete pl.offAt; delete pl.away; } else { pl.offAt = at; dropped = true; }
  }
  if (dropped) resolveBallots(s, at);   // once, on the final picture; a reconnect alone never decides a vote
  s.t = at;
  s.seq += 1;
  prune(s);
  return s;
}

// ---------- scoring ----------

function intersect(xs, ys) {
  return xs.filter((x) => ys.includes(x));
}

function fitInfo(data, A, B) {
  const theyOffer = intersect(B.offers, A.needs);   // what B brings that A needs
  const iOffer = intersect(A.offers, B.needs);      // what A brings that B needs
  const audience = A.audience === B.audience;
  const fit = CONFIG.fitPerMatch * (theyOffer.length + iOffer.length) + (audience ? CONFIG.audienceBonus : 0);
  return { fit, theyOffer, iOffer, audience, matches: [...iOffer, ...theyOffer] };
}

// BUY and stake have a buyer (deal.a) and a target (deal.b). Some risks only make sense on one side: the buyer is
// the one who overpays or drifts from its strategy, and the hidden problems a due diligence would find sit in the
// company being bought. Every other risk, and every risk in a MERGE, contract or joint venture, counts for both.
export const DIRECTIONAL_KINDS = ['buy', 'stake'];
export const RISK_SIDE = { overpay: 'buyer', misalign: 'buyer', diligence: 'target' };

// The Cultural clash cards say "vs a corporate parent" / "vs a corporate giant", so they only hit when the partner
// is a large or giant company bigger than the card's owner. Founder meets founder is no culture clash.
export const CULTURE_PARTNER_TIERS = ['large', 'giant'];
export function cultureFits(c, partner, data = DEFAULT_DATA) {
  if (!partner) return true;   // no partner given (an old caller): the card's own triggers decide
  const tiers = (data && data.TIERS) || DEFAULT_DATA.TIERS;
  const pi = tiers.indexOf(partner.tier);
  return CULTURE_PARTNER_TIERS.includes(partner.tier) && pi > tiers.indexOf(c.tier);
}

// Does company c's risk hit this deal? side: 'a' (the buyer or proposer) or 'b' (the target). partner: the other
// company in the deal (needed for Cultural clash).
export function riskApplies(c, kind, side, partner, data = DEFAULT_DATA) {
  if (!c || !c.risk || !c.risk.triggers.includes(kind)) return false;
  if (c.risk.term === 'culture' && !cultureFits(c, partner, data)) return false;
  const only = DIRECTIONAL_KINDS.includes(kind) ? RISK_SIDE[c.risk.term] : null;
  if (only === 'buyer') return side === 'a';
  if (only === 'target') return side === 'b';
  return true;
}

// The label a risk card shows. A team whose Due Diligence lead checked that very company did its due diligence:
// the risk still hits (it was taken knowingly), but it is not "Poor due diligence".
export const KNOWN_DILIGENCE_LABEL = 'Due Diligence found it';
function riskLabel(data, term, known) {
  return known && term === 'diligence' ? KNOWN_DILIGENCE_LABEL : data.TERMS[term];
}

export function scoreDeal(data, deal) {
  const A = company(data, deal.a);
  const B = company(data, deal.b);
  const kind = deal.kind;
  const { fit, matches, audience } = fitInfo(data, A, B);
  const share = CONFIG.share[kind];
  const cost = CONFIG.cost[kind];

  const blocked =
    (kind === 'buy' || kind === 'merge') &&
    A.tier === 'giant' &&
    B.tier === 'giant' &&
    A.industry.some((i) => B.industry.includes(i));

  let risks = [];
  let value;
  if (blocked) {
    risks = [{
      co: null,
      term: 'regulatory',
      label: 'Regulatory issues: blocked',
      text: 'Two giants in the same industry. Regulators say no.',
      penalty: 0,
      blocks: true,
    }];
    value = CONFIG.blockedValue;
  } else {
    // deal.known: the companies in this deal the OTHER side's Due Diligence had checked (set by makeDeal)
    const known = Array.isArray(deal.known) ? deal.known : [];
    for (const [c, side, partner] of [[A, 'a', B], [B, 'b', A]]) {
      if (riskApplies(c, kind, side, partner, data)) {
        const k = known.includes(c.id);
        const r = { co: c.id, term: c.risk.term, label: riskLabel(data, c.risk.term, k), text: c.risk.text, penalty: c.risk.penalty };
        if (k) r.known = true;
        risks.push(r);
      }
    }
    const pen = risks.reduce((n, r) => n + r.penalty, 0);
    value = Math.round(fit * share - cost - pen);
  }

  // no fit at all (fit 0) gained nothing, even a free contract that scores 0: Strategic misalignment, not MEH
  const outcome = blocked || fit <= 0 ? 'failed' : value >= CONFIG.successAt ? 'success' : value >= 0 ? 'meh' : 'failed';

  let real = null;
  const rp = data.REAL_PAIRS.find((p) => (p.a === deal.a && p.b === deal.b) || (p.a === deal.b && p.b === deal.a));
  // BUY and stake have a direction: Poppi buying PepsiCo is not what happened, even though the pair is real
  const directional = !!rp && (rp.kind === 'buy' || rp.kind === 'stake');
  if (rp) real = { text: rp.text, kind: rp.kind, matched: rp.kind === kind && (!directional || deal.a === rp.a), src: rp.src || null };
  // Copying real life onto a weak score reads like the real companies got it wrong. A real contract is the low-risk
  // choice (data.js KINDS line: "Easy in, easy out."), so a matched MEH says it was a trade-off. Text only from data.js.
  if (real && real.matched && outcome === 'meh' && data.KINDS[kind]) {
    real.note = (kind === 'contract' ? 'Real life picked the safe deal: ' : 'Real life took this trade-off: ') + data.KINDS[kind].line;
  }

  return {
    fit,
    matches,
    matchesUnique: [...new Set(matches)],
    audience,
    share,
    cost,
    risks,
    blocked,
    value,
    outcome,
    real,
  };
}

export function summary(data, state) {
  const scored = state.deals.map((d) => ({ ...d, ...scoreDeal(data, d) }));
  const failed = scored.filter((d) => d.outcome === 'failed').length;
  const solo = data.COMPANIES.map((c) => c.id).filter((id) => !inDeal(state, id));
  return {
    scored,
    failureRate: scored.length ? failed / scored.length : 0,
    failed,
    total: scored.length,
    counts: {
      success: scored.filter((d) => d.outcome === 'success').length,
      meh: scored.filter((d) => d.outcome === 'meh').length,
      failed,
      blocked: scored.filter((d) => d.blocked).length,
    },
    solo,
  };
}

// Bots are left out of the tally once real students answer (SPEC section 8). A rehearsal has exactly one real
// phone (the facilitator's): its answer must not wipe the bots from the board, or the "count stops rising" cue cannot be
// practiced. So bots still count while there is at most one real phone in the room and in the drill.
export function drillDevs(state) {
  const all = Object.keys(state.drills);
  const real = all.filter((d) => !isBot(d));
  if (!real.length || real.length === all.length) return all;
  const humans = Object.keys(state.players).filter((d) => !isBot(d));
  const realDevs = new Set([...real, ...humans]);
  return realDevs.size <= 1 ? all : real;
}

export function drillTally(state) {
  const out = { finals: { acquire: 0, merge: 0, ally: 0 }, count: 0 };
  for (const k of DRILL_KEYS) out[k] = { pros: [0, 0, 0, 0], cons: [0, 0, 0, 0] };
  for (const dev of drillDevs(state)) {
    const d = state.drills[dev];
    out.count += 1;
    out.finals[d.final] += 1;
    for (const k of DRILL_KEYS) {
      out[k].pros[d.picks[k].pro] += 1;
      out[k].cons[d.picks[k].con] += 1;
    }
  }
  return out;
}

// ---------- role intel (pure, from data.js) ----------

const tagObj = (data, t) => ({ tag: t, label: data.TAGS[t] });
const costLevel = (cost) => (cost <= 0 ? 0 : cost <= 3 ? 1 : cost <= 5 ? 2 : 3);
const COST_LABEL = ['No extra cost', '$', '$$', '$$$'];

function isBlockedPair(A, B) {
  return A.tier === 'giant' && B.tier === 'giant' && A.industry.some((i) => B.industry.includes(i));
}

// role: ceo | cfo | dd | integ | board. extra: { investigated: [companyId], limit }
export function roleIntel(data, coId, role, extra = {}) {
  const me = company(data, coId);
  if (!me || !ROLE_IDS.includes(role)) return null;
  const others = data.COMPANIES.filter((c) => c.id !== coId);
  switch (role) {
    case 'ceo':
      return {
        role, co: coId,
        needs: me.needs.map((t) => tagObj(data, t)),
        offers: me.offers.map((t) => tagObj(data, t)),
        tieBreak: true,
      };
    case 'cfo':
      return {
        role, co: coId,
        rows: others.map((o) => {
          const f = fitInfo(data, me, o);
          return {
            co: o.id, name: o.name, fit: f.fit,
            options: KIND_IDS.map((k) => {
              const cost = CONFIG.cost[k];
              const payoff = Math.round(f.fit * CONFIG.share[k]);
              // a BUY also pays our own risk card when it hits us as the buyer (Overpayment): the team knows that card
              // (CEO tab), so the price it weighs includes it. Partner risks stay Due Diligence's job.
              const own = k === 'buy' && riskApplies(me, 'buy', 'a', o, data) ? me.risk.penalty : 0;
              return {
                kind: k, label: data.KINDS[k].label, cost, level: costLevel(cost), costLabel: COST_LABEL[costLevel(cost)],
                payoff, tooExpensive: cost + own > payoff,
                allowed: k === 'merge' ? canMerge(me, o, data) : k === 'buy' ? canBuy(me, o, data) : true,
              };
            }),
          };
        }),
      };
    case 'dd': {
      const limit = extra.limit || CONFIG.investigations;
      const done = (extra.investigated || []).filter((id) => company(data, id));
      return {
        role, co: coId, limit, used: done.length, left: Math.max(0, limit - done.length),
        picks: done.map((id) => {
          const c = company(data, id);
          return {
            co: id, name: c.name, term: c.risk.term, label: data.TERMS[c.risk.term], text: c.risk.text,
            // null: this card can never hit a deal with your company (Cultural clash needs a large or giant partner)
            triggers: c.risk.term === 'culture' && !cultureFits(c, me, data)
              ? null : c.risk.triggers.map((k) => ({ kind: k, label: data.KINDS[k].label })),
            // 'buyer': in a BUY or stake it only counts when this company is the buyer; 'target': only when it is
            // the one being bought; null: always
            side: RISK_SIDE[c.risk.term] || null,
          };
        }),
        targets: others.map((o) => ({ co: o.id, name: o.name, done: done.includes(o.id) })),
      };
    }
    case 'integ':
      return {
        role, co: coId,
        rows: others.map((o) => {
          const f = fitInfo(data, me, o);
          return {
            co: o.id, name: o.name, fit: f.fit,
            stars: f.fit > 0 ? Math.min(5, 1 + Math.floor(f.fit / 10)) : 0,   // 0: no fit (the reveal's Strategic misalignment)
            theyOffer: f.theyOffer.map((t) => tagObj(data, t)),
            iOffer: f.iOffer.map((t) => tagObj(data, t)),
            audience: f.audience,
          };
        }),
      };
    case 'board': {
      const pairs = [];
      for (let i = 0; i < data.COMPANIES.length; i++) {
        for (let j = i + 1; j < data.COMPANIES.length; j++) {
          const A = data.COMPANIES[i];
          const B = data.COMPANIES[j];
          if (isBlockedPair(A, B)) {
            pairs.push({ a: A.id, b: B.id, aName: A.name, bName: B.name, industry: A.industry.filter((x) => B.industry.includes(x)), mine: A.id === coId || B.id === coId });
          }
        }
      }
      return { role, co: coId, kinds: ['buy', 'merge'], pairs, mine: pairs.filter((p) => p.mine).map((p) => (p.a === coId ? p.b : p.a)) };
    }
    default:
      return null;
  }
}

// ---------- views ----------

function ballotView(s, b, dev) {
  const data = dataOf(s);
  const t = tally(s, b);
  const verb = VERB[b.kind];
  let text;
  if (b.type === 'propose') {
    const toName = cname(data, b.to);
    text = b.by === dev ? 'You want to ' + verb + ' ' + toName + '.' : 'Your ' + ROLES[b.byRole].who + ' wants to ' + verb + ' ' + toName + '.';
  } else {
    text = cname(data, b.from) + ' wants to ' + verb + ' us.';
  }
  return {
    id: b.id, type: b.type, from: b.from, to: b.to, fromName: cname(data, b.from), toName: cname(data, b.to),
    kind: b.kind, label: data.KINDS[b.kind].label, line: data.KINDS[b.kind].line, text,
    byRole: b.byRole, mine: b.by === dev, myVote: b.votes[dev] === undefined ? null : b.votes[dev],
    yes: t.yes, no: t.no, total: t.total, expiresAt: b.expiresAt,
  };
}

function resultFor(s, team) {
  const data = dataOf(s);
  if (!team || !team.co) return null;
  if (!['reveal', 'mirror', 'drill', 'wrap'].includes(s.phase)) return null;
  const d = dealOf(s, team.co);
  if (d) {
    if (s.phase === 'reveal' && !s.revealed.includes(d.id)) return null;
    const sc = scoreDeal(data, d);
    const partner = d.a === team.co ? d.b : d.a;
    return {
      kind: 'deal', deal: d.id, dealKind: d.kind, label: data.KINDS[d.kind].label, house: d.house, a: d.a, b: d.b,
      partner, partnerName: cname(data, partner), outcome: sc.outcome, value: sc.value, fit: sc.fit, cost: sc.blocked ? 0 : sc.cost,
      matches: sc.matchesUnique.map((t) => data.TAGS[t]), audience: sc.audience, blocked: sc.blocked,
      risks: sc.risks.map((r) => ({ co: r.co, term: r.term, label: r.label, text: r.text, penalty: r.penalty, blocks: !!r.blocks, ...(r.known ? { known: true } : {}) })),
      real: sc.real,
    };
  }
  const allShown = s.deals.every((x) => s.revealed.includes(x.id));
  if (s.phase === 'reveal' && !allShown) return null;
  return { kind: 'solo', text: (data.SOLO_FACTS && data.SOLO_FACTS[team.co]) || 'No deal this round.' };
}

function wrapView(s) {
  const sum = summary(dataOf(s), s);
  return {
    failureRate: sum.failureRate, failed: sum.failed, total: sum.total, counts: sum.counts,
    benchmark: CONFIG.benchmarkFail,
  };
}

export function viewFor(state, dev, now) {
  const s = state;
  const data = dataOf(s);
  const p = s.players[dev] || null;
  const team = p ? s.teams[p.grp] || null : null;
  const phase = s.phase;
  const playing = phase === 'join' || phase === 'deal';
  const view = {
    v: 2, gen: s.gen, seq: s.seq, phase, step: s.step, screen: 'group',
    timer: { endsAt: s.dealEndsAt, paused: !!s.paused, left: s.paused ? s.pausedLeft : null },
    me: null, team: null, groups: null, pick: null, intel: null, floor: null, vote: null, deal: null,
    result: null, wrap: null, drill: null, log: [],
  };
  if (now !== undefined) view.now = now;
  if (s.ended) {
    view.screen = 'ended';
    return view;
  }

  if (s.coldOpen) {
    const { scenario, stage, votes } = s.coldOpen;
    const round = coldStages.indexOf(stage) < 3 ? 1 : 2;
    view.screen = 'coldOpen';
    view.coldOpen = { scenario, stage, choice: votes[dev]?.[round] || null };
    return view;
  }
  // roles go by the seated members (ghosts left by another browser hold no role)
  let seats = team ? seatedMembers(s, team) : [];
  let myIdx = seats.indexOf(dev);
  if (team && myIdx < 0) { seats = team.members.slice(); myIdx = seats.indexOf(dev); }
  if (team && myIdx >= 0) {
    const size = seats.length;
    const roles = rolesFor(size, myIdx);
    view.me = {
      grp: team.grp, role: roles[0], roles, roleLabels: roles.map((r) => ROLES[r].label), av: p.av,
      index: myIdx, solo: size === 1, connected: p.connected !== false,
    };
    view.team = {
      grp: team.grp, co: team.co, name: team.co ? cname(data, team.co) : null, size,
      // the reveal view carries no deal until it is shown: this tells the "eyes up" card whether a result is coming
      hasDeal: !!(team.co && dealOf(s, team.co)),
      members: seats.map((d, i) => {
        const r = rolesFor(size, i);
        return { role: r[0], roles: r, av: s.players[d].av, connected: s.players[d].connected !== false, you: d === dev };
      }),
    };
  }

  if (playing && !team) {
    view.screen = 'group';
    const counts = {};
    for (const g of Object.keys(s.teams)) counts[g] = s.teams[g].members.filter((d) => !isAway(s, d)).length;
    view.groups = { max: CONFIG.maxGroup, sizes: counts };
  } else if (playing && team && !team.co) {
    view.screen = myIdx === 0 ? 'pick' : 'waitpick';
    view.pick = {
      companies: data.COMPANIES.map((c) => {
        const t = teamOfCo(s, c.id);
        return { co: c.id, name: c.name, taken: !!t || inDeal(s, c.id), grp: t ? t.grp : null };
      }),
    };
  } else if (playing && team) {
    const co = team.co;
    const inv = team.checks || [];
    view.intel = {};
    for (const r of view.me.roles) view.intel[r] = roleIntel(data, co, r, { investigated: inv, limit: CONFIG.investigations });
    const deal = dealOf(s, co);
    if (deal) {
      const partner = deal.a === co ? deal.b : deal.a;
      view.deal = {
        id: deal.id, kind: deal.kind, label: data.KINDS[deal.kind].label, partner, partnerName: cname(data, partner),
        house: deal.house, partnerGrp: deal.a === co ? deal.gb : deal.ga,
      };
      // a deal made from an offer: true when the offer came TO this team (it said yes). A hand-entered deal has no side.
      if (deal.offer) view.deal.offeredToUs = deal.b === co;
    }
    const open = s.ballots.filter((b) => b.status === 'open' && b.grp === team.grp);
    const unvoted = open.find((b) => b.votes[dev] === undefined);
    if (phase === 'deal') {
      const prop = open.find((b) => b.type === 'propose') || null;
      const pend = s.offers.find((o) => o.status === 'pending' && o.from === co) || null;
      const held = houseHeld(s);
      const targets = data.COMPANIES.map((c) => {
        if (c.id === co) return { co: c.id, name: c.name, status: 'mine', grp: team.grp, kinds: [] };
        const t = teamOfCo(s, c.id);
        if (inDeal(s, c.id)) return { co: c.id, name: c.name, status: 'deal', grp: t ? t.grp : null, kinds: [] };
        const kinds = deal ? [] : KIND_IDS.filter((k) => pairCheck(s, co, c.id, k).ok);
        const row = { co: c.id, name: c.name, status: t ? 'team' : 'house', grp: t ? t.grp : null, kinds };
        if (!t && held) row.held = true;   // the Computer keeps it for a group that has no company yet
        return row;
      });
      view.floor = {
        open: true,
        canPropose: !deal && !open.length,   // false while any team vote is open (its proposal or an incoming offer)
        proposal: prop ? ballotView(s, prop, dev) : null,
        pendingOut: pend ? {
          offer: pend.id, to: pend.to, toName: cname(data, pend.to), kind: pend.kind, label: data.KINDS[pend.kind].label,
          toTeam: pend.toGrp != null,
        } : null,
        incoming: open.filter((b) => b.type === 'incoming').map((b) => ballotView(s, b, dev)),
        targets,
      };
      view.vote = unvoted ? ballotView(s, unvoted, dev) : null;
      view.screen = view.vote ? 'vote' : deal ? 'deal' : 'floor';
    } else {
      view.screen = 'team';
    }
    // the team's own events, so the phone can say what happened and what to do next (toasts)
    view.log = s.events.filter((e) => e.grp === team.grp || e.toGrp === team.grp).slice(-8).map((e) => {
      const o = { id: e.id, ts: e.ts, type: e.type, text: e.text };
      for (const k of ['from', 'to', 'kind', 'passed', 'ballotType', 'why', 'ballot', 'yes', 'no']) if (e[k] !== undefined) o[k] = e[k];
      return o;
    });
  } else if (phase === 'reveal' || phase === 'mirror') {
    view.result = resultFor(s, team);
    view.screen = view.result ? 'result' : 'eyes';
    if (team && team.co && view.result && view.result.kind === 'deal') {
      const d = dealOf(s, team.co);
      if (d) view.deal = { id: d.id, kind: d.kind, label: data.KINDS[d.kind].label, partner: d.a === team.co ? d.b : d.a, partnerName: cname(data, d.a === team.co ? d.b : d.a), house: d.house };
    }
  } else if (phase === 'drill') {
    view.screen = 'drill';
    view.result = resultFor(s, team);
  } else {
    view.screen = 'wrap';
    view.result = resultFor(s, team);
  }

  if (phase === 'wrap') view.wrap = wrapView(s);
  if (phase === 'drill' || phase === 'wrap') {
    const d = s.drills[dev];
    view.drill = { stage: drillStage(s), sent: !!d, final: d ? d.final : null, picks: d ? d.picks : null };
    if (s.drillRevealed) view.drill.answer = data.DRILL?.answer?.final || 'acquire';
  }
  return view;
}

function teamRanking(s, data, teams, scored) {
  // Legacy player deals carry their originating offer. Legacy manual entries have no phase marker.
  const closes = scored.filter(d => !d.blocked && (d.inMarket ?? !!d.offer) && Number.isFinite(d.at))
    .sort((a, b) => a.at - b.at || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const groups = new Set(teams.filter(t => t.co || t.size).map(t => t.grp));
  for (const d of scored) for (const grp of [d.ga, d.gb]) if (Number.isInteger(grp)) groups.add(grp);
  const rows = Array.from(groups, grp => {
    const deals = scored.filter(d => d.ga === grp || d.gb === grp);
    const d = deals[0];
    const co = d ? (d.ga === grp ? d.a : d.b) : s.teams[grp]?.co ?? null;
    const place = d ? closes.indexOf(d) + 1 : 0;
    const speed = place && place <= 3 ? 4 - place : 0;
    const awards = [...(s.awards?.[grp] || [])];
    const base = d?.value ?? 0;
    const counts = s.activity?.[grp];
    return {
      grp, co, name: co ? cname(data, co) : null, dealId: d?.id ?? null,
      kind: d?.kind ?? null, outcome: d?.outcome ?? null, base, speed,
      closePlace: place || null, closeMs: place ? d.closeMs ?? null : null,
      manual: awards.length, awards, total: base + speed + awards.length,
      proposals: counts?.proposals ?? (s.activityComplete ? 0 : null),
      offers: counts?.offers ?? (s.activityComplete ? 0 : null),
      closed: deals.filter(deal => !deal.blocked).length,
    };
  });
  rows.sort((a, b) => b.total - a.total || b.base - a.base || a.grp - b.grp);
  return { rows, activityComplete: s.activityComplete === true };
}

export function presenterView(state, now) {
  const s = state;
  const data = dataOf(s);
  const open = s.ballots.filter((b) => b.status === 'open');
  const sum = summary(data, s);
  const teams = Object.keys(s.teams).map(Number).sort((a, b) => a - b).map((g) => {
    const t = s.teams[g];
    const seats = seatedMembers(s, t);
    const size = seats.length;
    const d = t.co ? dealOf(s, t.co) : null;
    const vb = open.find((b) => b.grp === g && b.type === 'propose') || null;
    const ib = open.filter((b) => b.grp === g && b.type === 'incoming');
    return {
      grp: g, co: t.co, name: t.co ? cname(data, t.co) : null, size,
      connected: connectedMembers(s, t).length,
      members: seats.map((dv, i) => {
        const r = rolesFor(size, i);
        const pl = s.players[dv];
        return { role: r[0], roles: r, av: pl.av, connected: pl.connected !== false, bot: isBot(dv) };
      }),
      away: t.members.filter((dv) => isAway(s, dv)).length,
      deal: d ? d.id : null,
      voting: vb ? vb.id : null,
      incoming: ib.map((b) => b.id),
      checks: (t.checks || []).length,
    };
  });
  const companies = data.COMPANIES.map((c) => {
    const t = teamOfCo(s, c.id);
    const d = dealOf(s, c.id);
    return { co: c.id, name: c.name, tier: c.tier, grp: t ? t.grp : null, house: !t, deal: d ? d.id : null, status: d ? 'deal' : t ? 'team' : 'open' };
  });
  const ballotP = (b) => {
    const t = tally(s, b);
    return {
      id: b.id, type: b.type, grp: b.grp, co: b.co, from: b.from, to: b.to, kind: b.kind, role: b.byRole,
      yes: t.yes, no: t.no, total: t.total, at: b.at, expiresAt: b.expiresAt, status: b.status,
    };
  };
  return {
    v: 2, gen: s.gen, seq: s.seq, step: s.step, phase: s.phase, ...(now !== undefined ? { now } : {}),
    ...(s.ended ? { ended: true } : {}),
    timer: { endsAt: s.dealEndsAt, paused: !!s.paused, left: s.paused ? s.pausedLeft : null, seconds: CONFIG.dealSeconds },
    counts: {
      players: Object.keys(s.players).length,
      connected: Object.keys(s.players).filter((d) => isConn(s, d)).length,
      teams: teams.length,
      claimed: teams.filter((t) => t.co).length,
      deals: s.deals.length,
      free: freeCount(s),         // companies with no group and no deal (the M panel shows it)
      held: houseHeld(s),         // true: the Computer says no to new offers, so a late group can still pick
    },
    teams,
    ...(PHASES.indexOf(s.phase) >= 2 && { teamRanking: teamRanking(s, data, teams, sum.scored) }),
    companies,
    ballots: open.map(ballotP),
    ...(s.coldOpen && { coldOpen: {
      scenario: s.coldOpen.scenario, stage: s.coldOpen.stage,
      ...(coldVoteMs[s.coldOpen.stage] && { voteEndsAt: s.coldOpen.voteEndsAt }),
      counts: [1, 2].map(round => {
        const counts = { buy: 0, merge: 0, team: 0 };
        for (const vote of Object.values(s.coldOpen.votes)) if (vote[round]) counts[vote[round]]++;
        return counts;
      }),
    } }),
    recentBallots: s.ballots.filter((b) => b.status !== 'open').slice(-6).map((b) => ({ ...ballotP(b), why: b.why || null })),
    offers: s.offers.filter((o) => o.status === 'pending').map((o) => ({ ...o })),
    recentOffers: s.offers.filter((o) => o.status !== 'pending').slice(-8).map((o) => ({ ...o })),
    deals: s.deals.map((d) => {
      const sc = scoreDeal(data, d);
      return {
        id: d.id, a: d.a, b: d.b, kind: d.kind, label: data.KINDS[d.kind].label, ga: d.ga, gb: d.gb, house: d.house, at: d.at,
        revealed: s.revealed.includes(d.id),
        score: {
          fit: sc.fit, matches: sc.matchesUnique.map((t) => data.TAGS[t]), audience: sc.audience, share: sc.share, cost: sc.cost,
          risks: sc.risks, blocked: sc.blocked, value: sc.value, outcome: sc.outcome, real: sc.real,
        },
      };
    }),
    revealed: s.revealed.slice(),
    events: s.events.slice(),
    drill: { stage: drillStage(s), ...drillTally(s), sent: drillDevs(s).length, ...(s.drillRevealed ? { revealed: true } : {}) },
    summary: {
      failureRate: sum.failureRate, failed: sum.failed, total: sum.total, counts: sum.counts, solo: sum.solo,
      benchmark: CONFIG.benchmarkFail,
    },
    bots: { on: s.bots.on, groups: s.bots.groups, ...(s.bots.rehearsal ? { rehearsal: true } : {}) },
  };
}

// ---------- bots (fake groups and members, driven through the same messages as real phones) ----------

export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(a, b) {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

const BOT_SIZES = [1, 2, 2, 3, 3, 3, 4, 4, 5, 6];

// The bot groups: highest free group numbers first. A group with a human in it (or a company given by hand to a
// group with no phones) is never a bot group: humans get bot teammates from worker/botfill.js instead.
export function botPlan(state) {
  const n = Math.max(0, Math.min(CONFIG.maxGroup, state.bots.groups | 0));
  const lateN = !state.bots.rehearsal && n > 3 ? Math.round(n * 0.12) : 0;
  const plan = [];
  const notMine = (g) => {
    const t = state.teams[g];
    if (!t) return false;
    if (t.members.some((d) => !isBot(d))) return true;
    return !!t.co && !t.members.length;
  };
  for (let grp = CONFIG.maxGroup; grp >= 1 && plan.length < n; grp--) {
    if (notMine(grp)) continue;
    const i = plan.length;
    plan.push({
      grp,
      size: BOT_SIZES[hash2(state.bots.seed, grp) % BOT_SIZES.length],
      late: i >= n - lateN,
      lateAt: 20 + (hash2(state.bots.seed, grp + 99) % 150),   // seconds into the deal window
    });
  }
  return plan;
}

export const botDev = (grp, i) => 'bot-' + grp + '-' + (i + 1);
// Practice: bots make no offer to or for a team with a human in it until this much of the window is left.
export const BOT_LAST_MINUTE_MS = 60000;

// Returns the messages the bots send right now. The caller applies them with reduce(state, msg, now).
export function botStep(state, now, rng = Math.random) {
  if (!state.bots || !state.bots.on) return [];
  const data = dataOf(state);
  const msgs = [];
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const plan = botPlan(state);
  const elapsed = state.phase === 'deal' && state.dealStartAt != null ? (now - state.dealStartAt) / 1000 : 0;
  const left = state.paused ? state.pausedLeft : state.dealEndsAt != null ? state.dealEndsAt - now : null;
  const ids = data.COMPANIES.map((c) => c.id);

  // joins and claims
  if (state.phase === 'join' || state.phase === 'deal') {
    let joins = 0;
    for (const g of plan) {
      if (joins >= 3) break;
      if (g.late && !(state.phase === 'deal' && elapsed >= g.lateAt)) continue;
      for (let i = 0; i < g.size; i++) {
        const dev = botDev(g.grp, i);
        if (state.players[dev]) continue;
        if (rng() < 0.7) { msgs.push({ t: 'join', dev, grp: g.grp }); joins++; }
        break;   // one new member per group per step
      }
    }
    for (const g of plan) {
      const team = state.teams[g.grp];
      if (!team || team.co) continue;
      const bot = team.members.find(isBot);
      if (!bot || rng() > 0.5) continue;
      const free = ids.filter((id) => !teamOfCo(state, id) && !inDeal(state, id));
      if (!free.length) continue;
      msgs.push({ t: 'claim', dev: bot, co: pick(free) });
    }
  }

  const fitOf = (a, b) => fitInfo(data, company(data, a), company(data, b)).fit;

  if (state.phase === 'deal') {
    for (const g of plan) {
      const team = state.teams[g.grp];
      if (!team || !team.co) continue;
      const bots = team.members.filter((d) => isBot(d) && isConn(state, d));
      if (!bots.length) continue;
      // votes
      for (const b of state.ballots) {
        if (b.status !== 'open' || b.grp !== g.grp) continue;
        for (const d of bots) {
          if (b.votes[d] !== undefined || rng() > 0.45) continue;
          let pYes = 0.9;
          if (b.type === 'incoming') pYes = fitOf(b.from, b.to) > 0 ? 0.75 : 0.35;
          msgs.push({ t: 'vote', dev: d, ballot: b.id, yes: rng() < pYes });
        }
      }
      if (inDeal(state, team.co)) continue;
      // investigations: a Due Diligence bot looks at someone now and then
      for (const d of bots) {
        if (rolesOfDev(state, d).includes('dd') && (team.checks || []).length < CONFIG.investigations && rng() < 0.04) {
          const cands = ids.filter((id) => id !== team.co && !(team.checks || []).includes(id));
          if (cands.length) msgs.push({ t: 'investigate', dev: d, co: pick(cands) });
        }
      }
      // proposals
      const voting = state.ballots.some((b) => b.status === 'open' && b.grp === g.grp);
      if (voting) continue;
      const mine = state.offers.find((o) => o.status === 'pending' && o.from === team.co);
      if (mine ? rng() > 0.03 : rng() > 0.12) continue;
      // only companies this team may offer to now (a company the Computer is saving for a late group is skipped).
      // A team with a human in it gets no bot offer before the last minute, so a practice run leaves the human
      // time to make the team's own offer (worker/botfill.js holds the human's bot teammates to the same rule).
      const lastMinute = typeof left === 'number' && left <= BOT_LAST_MINUTE_MS;
      const humanCo = (id) => { const t = teamOfCo(state, id); return !!t && t.members.some((d) => !isBot(d)); };
      const cands = ids.filter((id) => id !== team.co && !inDeal(state, id) && (lastMinute || !humanCo(id)) && KIND_IDS.some((k) => pairCheck(state, team.co, id, k).ok));
      if (!cands.length) continue;
      const w = cands.map((id) => Math.exp(fitOf(team.co, id) / 30));
      let r = rng() * w.reduce((x, y) => x + y, 0);
      let to = cands[cands.length - 1];
      for (let i = 0; i < cands.length; i++) { r -= w[i]; if (r <= 0) { to = cands[i]; break; } }
      const kinds = KIND_IDS.filter((k) => pairCheck(state, team.co, to, k).ok);
      if (!kinds.length) continue;
      msgs.push({ t: 'propose', dev: pick(bots), to, kind: pick(kinds) });
    }
  }

  if (state.phase === 'drill' && drillStage(state) === 'open') {
    for (const dev of Object.keys(state.players)) {
      if (!isBot(dev) || state.drills[dev] || rng() > 0.3) continue;
      const picks = {};
      for (const k of DRILL_KEYS) picks[k] = { pro: Math.floor(rng() * 4), con: Math.floor(rng() * 4) };
      msgs.push({ t: 'drill', dev, picks, final: pick(DRILL_KEYS) });
    }
  }
  return msgs.slice(0, 14);
}

// ---------- demo and simulation ----------

const T0 = 1800000000000;   // fixed fake clock: demos are deterministic

// Plays a whole fake game with bots. opts: groups (0-12), seed, until (a phase), drillers (extra phones in the drill),
// stopAt: 'full' | number of seconds into the deal window to stop at.
export function fakeGameRun(data, opts = {}) {
  const groups = Math.max(0, Math.min(CONFIG.maxGroup, Math.floor(opts.groups ?? 9)));
  const until = PHASES.includes(opts.until) ? opts.until : 'reveal';
  const rng = makeRng(opts.seed ?? 1);
  const counts = { msgs: 0, ok: 0 };
  let now = T0;
  let state = createGame(data);
  const apply = (m) => {
    const r = handle(state, m, now);
    counts.msgs += 1;
    if (r.ok) counts.ok += 1;
    state = r.state;
    return r;
  };
  const admin = (m) => apply({ t: 'admin', ...m });
  const step = (dt) => {
    now += dt;
    state = tick(state, now);
    for (const m of botStep(state, now, rng)) apply(m);
  };

  admin({ op: 'bots', on: groups > 0, groups, seed: (opts.seed ?? 1) * 7 + 3 });
  const joinLimit = opts.joinSteps ?? 40;
  if (until === 'join') {
    for (let i = 0; i < joinLimit; i++) step(CONFIG.botEveryMs);
    return { state, counts };
  }
  for (let i = 0; i < 40; i++) step(CONFIG.botEveryMs);
  now += 1000;
  admin({ op: 'phase', phase: 'deal' });
  const stopMs = opts.dealSeconds != null ? opts.dealSeconds * 1000 : CONFIG.dealSeconds * 1000;
  const startedAt = now;
  while (state.phase === 'deal' && now - startedAt < stopMs) step(CONFIG.botEveryMs);
  if (until === 'deal') return { state, counts };
  state = tick(state, now);
  const rank = PHASES.indexOf(until);
  if (rank >= PHASES.indexOf('reveal')) {
    if (state.phase !== 'reveal') admin({ op: 'phase', phase: 'reveal' });
    const nReveal = opts.revealed === undefined ? state.deals.length : opts.revealed;
    for (const d of state.deals.slice(0, nReveal)) { now += 400; admin({ op: 'reveal', deal: d.id }); }
  }
  if (rank >= PHASES.indexOf('mirror')) { now += 1000; admin({ op: 'phase', phase: 'mirror' }); }
  if (rank >= PHASES.indexOf('drill')) {
    now += 1000;
    admin({ op: 'phase', phase: 'drill' });
    admin({ op: 'drillOpen' });
    const extra = opts.drillers ?? 8;
    for (let i = 0; i < extra; i++) {
      const picks = {};
      for (const k of DRILL_KEYS) picks[k] = { pro: Math.floor(rng() * 4), con: Math.floor(rng() * 4) };
      apply({ t: 'drill', dev: 'late-' + i, picks, final: DRILL_KEYS[Math.floor(rng() * 3)] });
      now += 200;
    }
    for (let i = 0; i < (opts.drillSteps ?? 8); i++) step(CONFIG.botEveryMs);
  }
  if (rank >= PHASES.indexOf('wrap')) { now += 1000; admin({ op: 'phase', phase: 'wrap' }); }
  return { state, counts };
}

// A presenterView for any projector step (present/?demo=N). opts: step (0..8), groups, seed, progress, revealed.
export function fakeGame(data, opts = {}) {
  const stepN = Number.isInteger(opts.step) ? Math.max(0, Math.min(8, opts.step)) : 3;
  const groups = opts.groups ?? 9;
  const seed = opts.seed ?? 3;
  let run;
  if (stepN <= 2) {
    run = fakeGameRun(data, { groups, seed, until: 'join', joinSteps: stepN === 0 ? 7 : 40 });
  } else if (stepN === 3) {
    run = fakeGameRun(data, { groups, seed, until: 'deal', dealSeconds: Math.round(CONFIG.dealSeconds * (opts.progress ?? 0.2)) });
    // keep playing a little until a team vote is on screen
    let { state } = run;
    let now = Math.max(state.t, T0);
    const rng = makeRng(seed + 1000);
    for (let i = 0; i < 40 && state.ballots.every((b) => b.status !== 'open') && state.phase === 'deal'; i++) {
      now += CONFIG.botEveryMs;
      state = tick(state, now);
      for (const m of botStep(state, now, rng)) state = handle(state, m, now).state;
    }
    run = { state };
  } else {
    const until = stepN === 4 ? 'reveal' : stepN <= 6 ? 'mirror' : stepN === 7 ? 'drill' : 'wrap';
    const probe = fakeGameRun(data, { groups, seed, until: 'reveal' });
    const half = Math.ceil(probe.state.deals.length / 2);
    run = fakeGameRun(data, { groups, seed, until, revealed: stepN === 4 ? (opts.revealed ?? half) : undefined });
  }
  const view = presenterView(run.state, run.state.t);
  view.step = stepN;
  return view;
}

// Canned phone views for EVERY phone screen (play/?demo=<name>). Built by playing a scripted game through the
// real engine, so the shapes are exactly what a live phone receives. Each value is a viewFor() result plus:
//   screenName  the key, and demoUi  a hint for client-side steps the engine does not know (propose flow, drill step,
//   connection status). demoUi is null when the view alone says it all.
export function demoPhoneViews(data) {
  const out = {};
  let s = createGame(data);
  let t = T0;
  const ap = (m) => { t += 50; s = handle(s, m, t).state; return s; };
  const adm = (m) => ap({ t: 'admin', ...m });
  const snap = (name, dev, demoUi = null) => {
    out[name] = JSON.parse(JSON.stringify({ ...viewFor(s, dev, t), screenName: name, demoUi }));
  };
  const join = (grp, n, co) => {
    for (let i = 1; i <= n; i++) ap({ t: 'join', dev: 'demo-' + grp + '-' + i, grp });
    if (co) ap({ t: 'claim', dev: 'demo-' + grp + '-1', co });
  };
  const d = (grp, i) => 'demo-' + grp + '-' + i;

  // join phase
  join(4, 3, 'poppi');
  join(5, 2, 'skims');
  join(1, 1, 'uber');
  join(6, 4, 'celsius');
  join(8, 1, 'dutch-bros');
  join(3, 5);
  snap('group', 'demo-stranger');
  join(7, 2);
  snap('pick', d(7, 1));
  snap('waitpick', d(7, 2));
  ap({ t: 'claim', dev: d(3, 1), co: 'nike' });
  snap('team-joined', d(3, 1));

  // deal window
  adm({ op: 'phase', phase: 'deal' });
  snap('intel-ceo', d(3, 1));
  snap('intel-cfo', d(3, 2));
  snap('intel-integ', d(3, 4));
  snap('intel-board', d(3, 5));
  snap('intel-merged', d(5, 1));
  snap('intel-all', d(1, 1));
  ap({ t: 'investigate', dev: d(3, 3), co: 'poppi' });
  snap('intel-dd', d(3, 3));
  snap('floor', d(3, 2));
  snap('propose-company', d(3, 2), { step: 'company' });
  snap('propose-kind', d(3, 2), { step: 'kind', to: 'skims' });
  snap('propose-ally', d(3, 2), { step: 'ally', to: 'skims', kind: 'team' });
  out.reconnecting = { ...JSON.parse(JSON.stringify(out.floor)), screenName: 'reconnecting', demoUi: { status: 'reconnecting' } };
  ap({ t: 'propose', dev: d(3, 2), to: 'skims', kind: 'buy' });
  snap('vote', d(3, 1));
  ap({ t: 'vote', dev: d(3, 1), yes: true });
  ap({ t: 'vote', dev: d(3, 3), yes: true });
  snap('waiting', d(3, 1));
  snap('vote-incoming', d(5, 1));
  ap({ t: 'vote', dev: d(5, 1), yes: false });      // Skims says no: that team is free for a manual deal below

  // a house deal (celsius + pepsico, a real pair) for the deal-done screen
  ap({ t: 'propose', dev: d(6, 2), to: 'pepsico', kind: 'stake' });
  ap({ t: 'vote', dev: d(6, 1), yes: true });
  ap({ t: 'vote', dev: d(6, 3), yes: true });
  snap('deal-done', d(6, 1));

  // manual deals picked from the real scoring so every outcome has an example
  const taken = new Set(['pepsico', 'celsius']);
  const freeIds = () => data.COMPANIES.map((c) => c.id).filter((id) => !taken.has(id) && !teamOfCo(s, id));
  const find = (a, want, only) => {
    for (const b of freeIds()) {
      if (b === a) continue;
      for (const k of KIND_IDS) {
        if (!pairCheck(s, a, b, k).ok) continue;
        const sc = scoreDeal(data, { a, b, kind: k });
        if (only ? only(sc) : sc.outcome === want) return { b, k };
      }
    }
    return null;
  };
  const book = (a, want, only) => {
    const f = find(a, want, only);
    if (f) { adm({ op: 'deal', from: a, to: f.b, kind: f.k }); taken.add(f.b); }
  };
  book('uber', 'failed', (sc) => sc.blocked);         // blocked by regulators (two giants, same industry)
  book('nike', 'failed', (sc) => !sc.blocked && sc.outcome === 'failed');
  book('poppi', 'meh');
  book('skims', 'success');

  // reveal
  adm({ op: 'phase', phase: 'reveal' });
  snap('eyes-up', d(3, 1));
  adm({ op: 'reveal', deal: 'all' });
  const resName = { success: 'my-result', meh: 'my-result-meh', failed: 'my-result-failed' };
  for (const [grp] of [[6], [4], [3], [5], [1]]) {
    const v = viewFor(s, d(grp, 1), t);
    if (!v.result || v.result.kind !== 'deal') continue;
    const name = v.result.blocked ? 'my-result-blocked' : resName[v.result.outcome];
    if (!out[name]) snap(name, d(grp, 1));
  }
  snap('my-result-solo', d(8, 1));

  // Strategy drill
  adm({ op: 'phase', phase: 'mirror' });
  adm({ op: 'phase', phase: 'drill' });
  adm({ op: 'drillOpen' });
  const picks = { acquire: { pro: 0, con: 1 }, merge: { pro: 2, con: 0 }, ally: { pro: 3, con: 2 } };
  snap('drill-acquire', d(3, 1), { step: 'acquire', picks: {} });
  snap('drill-merge', d(3, 1), { step: 'merge', picks: { acquire: picks.acquire } });
  snap('drill-ally', d(3, 1), { step: 'ally', picks: { acquire: picks.acquire, merge: picks.merge } });
  snap('drill-final', d(3, 1), { step: 'final', picks });
  ap({ t: 'drill', dev: d(3, 1), picks, final: 'ally' });
  for (let i = 0; i < 12; i++) ap({ t: 'drill', dev: 'demo-x-' + i, picks, final: DRILL_KEYS[i % 3] });
  snap('drill-sent', d(3, 1));

  // wrap
  adm({ op: 'phase', phase: 'wrap' });
  snap('wrap', d(3, 1));
  return out;
}
