// THE DEAL FLOOR phone: small pure rules (no DOM), so node can test them (tools/play-logic.test.mjs).
// Facts still come only from shared/data.js and the server view; these only decide wording and UI state.

// ---------- double-tap guard ----------
// After a screen or sheet changes, a second tap that lands within TAP_LOCK_MS is a ghost of the first one
// (a hurried thumb, or a tap the phone registered twice). It must not press whatever the new screen has there.
// A server-pushed change locks the whole screen for TAP_LOCK_MS. A change caused by a tap locks the area under that
// finger for TAP_LOCK_TAP_MS: a "tap twice to be sure" rhythm puts the second tap 450 to 600 ms after the first.
export const TAP_LOCK_MS = 400;
export const TAP_LOCK_TAP_MS = 800;
export const TAP_NEAR_PX = 64;
// How recent a finger-down must be for the change to count as caused by that tap.
export const TAP_CAUSE_MS = 1200;

// Make the lock for a screen or sheet change that happened at `now`. `lastTap` is {x, y, t} of the last finger-down.
// A change caused by a tap locks only the area around that tap; a change pushed by the server locks the whole screen.
// `lastTap.back` = that tap was on a "← Back" link: then a next tap on a Back link is let through (see tapBlocked).
export function makeTapLock(now, lastTap) {
  const caused = !!lastTap && now - lastTap.t <= TAP_CAUSE_MS;
  return {
    until: now + (caused ? TAP_LOCK_TAP_MS : TAP_LOCK_MS),
    x: caused ? lastTap.x : null, y: caused ? lastTap.y : null,
    back: caused && !!lastTap.back,
  };
}

// Screens where one tap SENDS something final (the TEAM UP kinds, the drill's final pick). There a press counts only
// when its finger-down came FRESH_PRESS_MS or more after the screen appeared: nobody reads a new screen and chooses
// faster than that, so an earlier press is the tail of the tap that opened the screen.
export const FRESH_PRESS_MS = 700;
const SEND_SCREENS = new Set(['propose:ally', 'drill:final']);
// The time from which a press on this screen counts (0 = any time). `key` is play.js keyOf().
export function armAt(key, shownAt) {
  return SEND_SCREENS.has(key) ? shownAt + FRESH_PRESS_MS : 0;
}
// Should this click be swallowed? `downAt` is the time of the finger-down that made it. Script and keyboard clicks pass.
export function pressTooSoon(armed, ev, downAt) {
  if (!armed || !ev || !ev.trusted || ev.detail === 0) return false;
  if (typeof downAt !== 'number') return false;
  return downAt < armed;
}

// Should this click be swallowed? `ev` = {trusted, detail, x, y, back}. Script clicks (tests) and keyboard clicks pass.
// Back after Back passes: "← Back, ← Back" to leave the offer flow is deliberate, and going back never sends anything.
export function tapBlocked(lock, ev, now) {
  if (!lock || now >= lock.until) return false;
  if (!ev || !ev.trusted || ev.detail === 0) return false;
  if (lock.back && ev.back) return false;
  if (lock.x == null) return true;
  const dx = (ev.x || 0) - lock.x;
  const dy = (ev.y || 0) - lock.y;
  return dx * dx + dy * dy <= TAP_NEAR_PX * TAP_NEAR_PX;
}

// ---------- vote ties (SPEC 3: the CEO's YES breaks a tie) ----------
// The small line on the vote sheet. Every member of a group of 2 or more is told who breaks a tie.
export function tieLine(isCeo, total) {
  if (!(Number(total) > 1)) return null;
  return isCeo ? 'If it ties, your YES decides.' : 'A tie goes to your CEO.';
}
// This phone's votes: a list of {id, type, from, to, kind, yes}, newest last. Remember one tap on a ballot view `b`.
export function rememberVote(list, b, yes) {
  const out = (Array.isArray(list) ? list : []).filter((x) => x.id !== b.id).slice(-19);
  out.push({ id: b.id, type: b.type, from: b.from, to: b.to, kind: b.kind, yes: !!yes });
  return out;
}
// How this phone voted on the ballot a voteResult log entry `e` closed: true / false / undefined.
// view.log carries no ballot id today, so it matches on type, from, to and kind (one open ballot per pair at a time).
export function myVoteOn(list, e) {
  if (!Array.isArray(list) || !e) return undefined;
  for (let i = list.length - 1; i >= 0; i--) {
    const x = list[i];
    if (e.ballot != null ? x.id === e.ballot : (x.type === e.ballotType && x.from === e.from && x.to === e.to && x.kind === e.kind)) return x.yes;
  }
  return undefined;
}
// The YES and NO counts of a voteResult: its yes / no fields, or the engine's own text "Group 7 votes YES (1 to 1)."
export function voteCounts(e) {
  if (!e) return null;
  if (typeof e.yes === 'number' && typeof e.no === 'number') return { yes: e.yes, no: e.no };
  const m = /\((\d+) to (\d+)\)/.exec(String(e.text || ''));
  return m ? { yes: Number(m[1]), no: Number(m[2]) } : null;
}
// A team vote `e` (a voteResult log entry) passed on a tie while this phone voted NO: say why the NO did not stop it.
// A tie can only pass on the CEO's YES (engine decide()). `myVote` = true / false / undefined (this phone's tap).
export function tieOverruled(e, myVote) {
  if (!e || e.type !== 'voteResult' || !e.passed || myVote !== false) return false;
  const c = voteCounts(e);
  return !!c && c.yes === c.no && c.no > 0;
}
export const TIE_TOAST = "Tie. Your CEO's YES decided.";

// ---------- pick sheet ----------
// The "Pick X?" sheet must close when another group takes X while it is open. Returns null or {grp, co}.
export function pickSheetTaken(pickSheet, view) {
  if (!pickSheet || !view || !view.pick || !Array.isArray(view.pick.companies)) return null;
  if (view.screen !== 'pick' && view.screen !== 'waitpick') return null;
  const p = view.pick.companies.find((c) => c.co === pickSheet);
  if (!p || !p.taken) return null;
  return { co: p.co, grp: p.grp || null };
}

// ---------- team votes ----------
// Which button (if any) is busy for this ballot. `voting` = {id, yes} from the last tap.
export function voteBusy(voting, ballot) {
  if (!voting || !ballot || voting.id !== ballot.id) return null;
  return voting.yes ? 'yes' : 'no';
}
// Keep `voting` only while the same ballot is still the one on screen.
export function keepVoting(voting, view) {
  if (!voting || !view || !view.vote) return null;
  return view.vote.id === voting.id ? voting : null;
}

// ---------- role card ----------
// Is a vote or an incoming offer open for this phone right now? Then nothing may cover it.
export function ballotOpen(view) {
  if (!view) return false;
  if (view.vote) return true;
  const inc = (view.floor && view.floor.incoming) || [];
  return inc.some((b) => b && b.myVote === null);
}
// What to do about roles this phone has not seen yet. Returns 'none' | 'card' | 'toast'.
// The full-screen card is the intro, shown once. A phone that already saw a role (roles shift when a teammate
// joins or drops, in the lobby too) gets a toast instead, and nothing ever covers an open vote.
export function roleCardMode(view, seen) {
  if (!view || !view.me || !view.team || !view.team.co) return 'none';
  if (!['team', 'floor', 'vote', 'deal'].includes(view.screen)) return 'none';
  const have = Array.isArray(seen) ? seen : [];
  const fresh = (view.me.roles || []).filter((r) => !have.includes(r));
  if (!fresh.length) return 'none';
  if (have.length) return 'toast';
  if (ballotOpen(view)) return 'none';   // first card waits until the vote is over
  return 'card';
}
// Roles this phone has seen in this game: memory first (storage can be blocked), storage as an extra.
export function mergeSeen(memRoles, storedRoles) {
  const out = [];
  for (const r of [...(memRoles || []), ...(storedRoles || [])]) if (typeof r === 'string' && !out.includes(r)) out.push(r);
  return out;
}

// ---------- wording ----------
const SHORT = { buy: 'BUY', merge: 'MERGE', contract: 'Contract', stake: 'Buy a stake', jv: 'Joint venture' };
// The data.js kind label without the "TEAM UP: " prefix, for use inside a sentence.
export function shortKind(kind, label) {
  if (label) return String(label).replace(/^TEAM UP:\s*/, '');
  return SHORT[kind] || String(kind || '');
}
// data.js KINDS lines are written from the buyer's side. A team receiving an offer reads them the other way round.
const TARGET_LINE = {
  buy: 'They would own you. They pay a premium.',
  stake: 'They would own a slice of you. Stronger tie.',
};
export function ballotLine(b) {
  if (!b) return '';
  const line = b.type === 'incoming' && TARGET_LINE[b.kind] ? TARGET_LINE[b.kind] : b.line;
  return shortKind(b.kind, b.label) + ': ' + (line || '');
}
// Headline on a vote card in the floor list.
export function proposalText(b) {
  if (!b) return '';
  if (b.type === 'incoming') return b.text || (b.fromName + ' wants to ' + shortKind(b.kind, b.label) + ' us.');
  // BUY takes its object directly ("BUY Spotify"), a stake is bought IN a company, the rest are done WITH one.
  const join = b.kind === 'buy' ? ' ' : (b.kind === 'stake' ? ' in ' : ' with ');
  return 'Team vote: ' + shortKind(b.kind, b.label) + join + b.toName;
}

// What to say once the server took this phone's offer. `sent` = {to, gen, logId} noted at send time (logId = the
// highest view.log id then). Returns undefined while the views do not show the offer yet, null for "say nothing"
// (the Deal made screen speaks, or the offer already ended and the log toast says why), or the toast text.
export function offerSentToast(sent, v) {
  if (!sent || !v) return null;
  if (v.gen !== sent.gen) return null;
  if (v.deal) return null;
  const log = Array.isArray(v.log) ? v.log : [];
  const seen = log.some((e) => e && e.type === 'propose' && e.id > sent.logId && e.to === sent.to);
  if (!seen) return undefined;
  const f = v.floor || {};
  if (f.proposal && f.proposal.type === 'propose' && f.proposal.to === sent.to) return 'Sent to your team’s vote!';
  if (f.pendingOut && f.pendingOut.to === sent.to) return 'Offer sent to ' + (f.pendingOut.toName || 'them') + '.';
  return null;
}
export function maxLogId(v) {
  const log = v && Array.isArray(v.log) ? v.log : [];
  return log.reduce((m, e) => Math.max(m, (e && e.id) || 0), 0);
}

// A greyed MERGE says why (the sizes, from data.js tiers) and what to try instead. Labels come from intel.js tierLabel.
export function mergeRefusal(myTier, theirTier, canBuy, canTeam) {
  const lines = [];
  if (myTier && theirTier && myTier !== theirTier) lines.push('Not equals: ' + myTier + ' vs ' + theirTier + '.');
  else lines.push('Too different in size to merge.');
  const alt = canBuy ? ' Try BUY.' : (canTeam ? ' Try TEAM UP.' : '');
  lines.push('MERGE is for equals.' + alt);
  return lines;
}
export function pendingLine(p) {
  return 'You offered: ' + shortKind(p && p.kind, p && p.label) + '. They are voting.';
}

// "You are with 1 person." counted this phone too. Say how many OTHERS are here.
export function groupCountLine(size) {
  const n = Math.max(0, (Number(size) || 1) - 1);
  if (n === 0) return 'You are the first one here.';
  return 'You + ' + n + (n === 1 ? ' teammate' : ' teammates') + ' here.';
}

// Deal-made line. `deal` is view.deal, `log` is view.log, `myCo` is this team's company.
// The team that SENT the offer reads "Group N said yes."; the team that ACCEPTED reads "Your team said yes to X.".
export function dealWho(deal, log, myCo) {
  const d = deal || {};
  if (d.house) return 'The Computer said yes at once.';
  const grp = d.partnerGrp ? 'Group ' + d.partnerGrp : null;
  const name = d.partnerName || 'them';
  let ours = typeof d.offeredToUs === 'boolean' ? d.offeredToUs : null;   // set by the engine if it sends one
  if (ours === null && myCo && d.partner) {
    const acc = (Array.isArray(log) ? log : []).filter((e) => e && e.type === 'accepted');
    if (acc.some((e) => e.to === myCo && e.from === d.partner)) ours = true;
    else if (acc.some((e) => e.from === myCo && e.to === d.partner)) ours = false;
  }
  if (ours === true) return 'Your team said yes to ' + name + '.';
  if (ours === false) return grp ? grp + ' said yes.' : 'They said yes.';
  return grp ? 'You and ' + grp + ' have a deal.' : 'You have a deal with ' + name + '.';
}

// ---------- result: the REAL LIFE card ----------
// The same head line as the projector's reveal (present/screens.js realHead). A matched pick gets its own line on the
// phone ("You picked what really happened!"), so it has no head here.
const REAL_CHOSE = { buy: 'They chose BUY.', merge: 'They chose MERGE.', contract: 'They chose a contract.', stake: 'They chose a stake.', jv: 'They chose a joint venture.' };
export function realHead(real, kind) {
  if (!real || real.matched) return '';
  if (!real.kind) return 'They made no deal.';
  // the same kind, but the real buyer was the other company (BUY and stake have a direction)
  if (real.kind === kind) return 'Same deal, other way round.';
  return REAL_CHOSE[real.kind] || '';
}

// ---------- pick screen ----------
// A late group can find every company already taken (claimed, or in a deal with the Computer).
export function noFreeCompany(view) {
  const list = (view && view.pick && Array.isArray(view.pick.companies)) ? view.pick.companies : [];
  return list.length > 0 && list.every((c) => c && c.taken);
}

// "Wrong group? Change it" on the team screen and the deal floor: a student who tapped the wrong number can move,
// the same rule as the engine's join (phase join or deal, not once the team has a deal). Hidden while the team is
// voting, so a move never changes the count of a vote already open.
export function canChangeGroup(view) {
  if (!view || !view.me || !view.team) return false;
  if (view.phase !== 'join' && view.phase !== 'deal') return false;
  if (view.deal) return false;
  if (ballotOpen(view)) return false;
  if (view.floor && view.floor.proposal) return false;
  // an offer to the team still open counts too, even after this phone voted: leaving would recount it
  if (view.floor && Array.isArray(view.floor.incoming) && view.floor.incoming.length) return false;
  return true;
}

// ---------- eyes up (reveal) ----------
// What the reveal's "eyes up" card says. The reveal view carries no deal for a team until its deal is shown, so the
// phone remembers what the deal floor said (`known`: {gen, co, deal, sure}). It is `sure` only when this phone saw the
// deal floor close while connected (a locked phone may have missed the deal its team made).
// 'coming': the team has a deal still to show. 'none': it made no deal (its card comes after every deal).
// 'watch': not known.
export function eyesNote(view, known) {
  const team = view && view.team;
  if (!team || !team.co) return 'watch';
  if (view.deal) return 'coming';
  // the engine says it (team.hasDeal, round 5.4); the phone's memory below is for a server without that field
  if (typeof team.hasDeal === 'boolean') return team.hasDeal ? 'coming' : 'none';
  if (!known || known.sure !== true || known.gen !== view.gen || known.co !== team.co || typeof known.deal !== 'boolean') return 'watch';
  return known.deal ? 'coming' : 'none';
}
// What to remember from a deal-floor view: does this team have a deal? null when there is nothing to remember.
export function dealMemo(view) {
  if (!view || view.phase !== 'deal' || !view.team || !view.team.co) return null;
  return { gen: view.gen, co: view.team.co, deal: !!view.deal, sure: false };
}
// The first reveal view after the deal floor: the memo becomes `sure` only if the phone stayed connected (`live`) from
// that deal-floor view to this one. Returns the memo to keep (the same object when nothing changes).
export function confirmDeal(known, view, live) {
  if (!known || known.sure || !live || !view || view.phase !== 'reveal') return known;
  if (!view.team || known.gen !== view.gen || known.co !== view.team.co) return known;
  return { ...known, sure: true };
}

// ---------- wrap ----------
// Numbers for the wrap gauge, or null when the room made no deals (then the phone says so, like the projector).
export function wrapStats(w) {
  if (!w || !(Number(w.total) > 0)) return null;
  const bm = Number.isFinite(w.benchmark) ? w.benchmark : 0.7;
  return { pct: Math.round((Number(w.failureRate) || 0) * 100), bm: Math.round(bm * 100), failed: w.failed, total: w.total };
}

// ---------- drill ----------
// The FOR and AGAINST card this student chose for one path, as text from shared/data.js DRILL. null if not chosen.
export function drillRecap(picks, options, step) {
  const p = picks && picks[step];
  const o = options && options[step];
  if (!p || !o || p.pro == null || p.con == null) return null;
  const pro = (o.pros || [])[p.pro];
  const con = (o.cons || [])[p.con];
  if (pro == null || con == null) return null;
  return { pro: String(pro), con: String(con) };
}

// ---------- joining a room ----------
// "Can't find that room" only when the server SAID so (roomExists false, or a 404). A slow or blocked network
// keeps the spinner and, after SLOW_JOIN_MS, adds a calm "still joining" line.
export const SLOW_JOIN_MS = 10000;
// shared/client.js roomExists() now says false only for the room's own 404 "No such room." and null otherwise
// (round 3). This fetch wrapper predates that and is kept as a second guard: it passes a 200 and the room's own
// 404 "No such room." and throws on anything else, so roomExists() says null (could not tell) and the phone keeps
// joining instead of "Can't find that room".
export function strictRoomFetch(f) {
  return async (url, init) => {
    const res = await f(url, init);
    if (res && res.status === 200) return res;
    if (res && res.status === 404) {
      let body = null;
      try { body = await (typeof res.clone === 'function' ? res.clone() : res).json(); } catch (e) { body = null; }
      if (body && body.reason === 'No such room.') return res;
    }
    throw new Error('Room check: no clear answer (' + (res ? res.status : 'none') + ')');
  };
}
export function joinState(o) {
  const s = o || {};
  if (s.hasView) return 'ready';
  if (s.exists === false || s.gone) return 'notfound';
  if ((Number(s.elapsed) || 0) >= SLOW_JOIN_MS) return 'slow';
  return 'wait';
}

// A school proxy can swallow the WebSocket upgrade: the socket never opens and never fails. shared/client.js waits
// 8 s per try and polls only after two tries (about 17 s). This wrapper closes a socket that has not opened in
// WS_OPEN_MS (WS_OPEN_AGAIN_MS right after a stall), so the long-poll fallback starts after about 5.5 s instead.
export const WS_OPEN_MS = 3500;
export const WS_OPEN_AGAIN_MS = 1500;
export function quickSocket(Real, opts) {
  if (typeof Real !== 'function') return null;
  const o = opts || {};
  const later = o.setTimeout || ((f, ms) => setTimeout(f, ms));
  const now = o.now || (() => Date.now());
  let lastStall = -Infinity;
  function QuickSocket(url, protocols) {
    const s = protocols === undefined ? new Real(url) : new Real(url, protocols);
    const ms = now() - lastStall < 10000 ? WS_OPEN_AGAIN_MS : WS_OPEN_MS;
    later(() => {
      if (s.readyState !== 0) return;   // opened, or already failed: nothing to do
      lastStall = now();
      try { s.close(); } catch (e) { /* ignore */ }
      // a stalled socket may never fire close; tell the client now (it handles a second close itself)
      if (typeof s.onclose === 'function') { try { s.onclose({ code: 1006, reason: 'open timeout' }); } catch (e) { /* ignore */ } }
    }, ms);
    return s;
  }
  QuickSocket.CONNECTING = 0; QuickSocket.OPEN = 1; QuickSocket.CLOSING = 2; QuickSocket.CLOSED = 3;
  return QuickSocket;
}

// ---------- phone Back button ----------
// One step back inside the game, or null when there is nothing to step back from (Back then leaves the page).
// {type: 'stay', text} keeps the phone on the page: leaving in the deal window drops this player from the team
// vote, so one stray Back (or Android back swipe) could pass a deal the team never agreed to.
const DRILL_ORDER = ['intro', 'acquire', 'merge', 'ally', 'final'];
export function backStep(ui, view) {
  if (!ui) return null;
  if (view && ballotOpen(view)) {
    const b = view.vote || ((view.floor && view.floor.incoming) || []).find((x) => x && x.myVote === null) || {};
    return { type: 'stay', text: b.type === 'incoming' ? 'Vote first: tap Accept or Decline.' : 'Vote first: tap Yes or No.' };
  }
  if (ui.pickSheet || ui.checkSheet) return { type: 'closeSheet' };
  if (ui.propose && ui.propose.step) {
    if (ui.propose.step === 'ally') return { type: 'propose', to: { step: 'kind', to: ui.propose.to } };
    if (ui.propose.step === 'kind') return { type: 'propose', to: { step: 'company' } };
    return { type: 'propose', to: null };
  }
  if (ui.changeGroup && view && view.me) return { type: 'stayGroup' };
  if (view && view.screen === 'drill' && !view.drill?.answer && ui.drill) {
    const sent = view.drill && view.drill.sent && !ui.drill.edit;
    const i = DRILL_ORDER.indexOf(ui.drill.step);
    if (!sent && i > 0) return { type: 'drill', to: DRILL_ORDER[i - 1] };
  }
  if (view && view.phase === 'deal' && view.team && view.team.co && ['floor', 'vote', 'deal'].includes(view.screen)) {
    return { type: 'stay', text: 'Stay on this page. Your team needs you.' };
  }
  return null;
}

// The "WHY IT FAILED" card when no risk hit and the price sank the deal: the same words as the projector
// (present/logic.js priceCard). A BUY or a stake uses the video's word, Overpayment; a joint venture names its setup costs;
// a MERGE pays no premium, its price is combining: the video's word, Integration challenges.
// A deal with no fit (fit 0 or less) had nothing to gain: Strategic misalignment, whatever the kind.
export function priceWhy(kind, TERMS, fit) {
  if (typeof fit === 'number' && fit <= 0) return { label: (TERMS && TERMS.misalign) || 'Strategic misalignment', text: 'No fit. Nothing to gain for the price.' };
  if (kind === 'buy' || kind === 'stake') return { label: (TERMS && TERMS.overpay) || 'Overpayment', text: 'The price was more than the fit.' };
  if (kind === 'jv') return { label: 'Price too high', text: 'Setup costs were more than the fit.' };
  if (kind === 'merge') return { label: (TERMS && TERMS.integration) || 'Integration challenges', text: 'Combining cost more than the fit.' };
  return { label: 'Price too high', text: 'The price was more than the fit.' };
}

// ---------- result: what each risk cost ----------
// The points a risk that hit took off the deal score, like the projector's reveal (present/logic.js pens).
// The engine's own number (risk.penalty) when the view carries it, else the same company's risk card in
// shared/data.js (the engine's penalty is c.risk.penalty). A blocked deal has no per-risk cost: 0.
// The phone's "Fit kept +N" row: the points the deal kind kept from the fit, before the price and the risks came off
// (the projector's KEEPS number). score + price + each risk's cost, so the rows on the card add up to the score.
// null for a blocked deal (it keeps nothing) or when nothing came off (the score already says it).
export function keptPoints(r, byCo) {
  if (!r || r.kind !== 'deal' || r.blocked || typeof r.value !== 'number') return null;
  const cost = r.cost > 0 ? r.cost : 0;
  const pens = (r.risks || []).reduce((a, k) => a + riskCost(k, false, byCo), 0);
  if (!cost && !pens) return null;
  return r.value + cost + pens;
}

// A risk on the result whose company the OTHER side's Due Diligence lead had checked (the engine's risk.known): the
// group found it and took it knowingly, like the projector's gold line (present/logic.js knownText). myCo: this
// phone's company. A risk on our own company was found by the partner's lead. label: the engine's
// KNOWN_DILIGENCE_LABEL. The "Poor due diligence" card already carries that label as its title: no second line.
export function knownNote(risk, myCo, label) {
  if (!risk || !risk.known || !label || risk.label === label) return '';
  return (risk.co === myCo ? 'Their ' : 'Your ') + label + '.';
}

export function riskCost(risk, blocked, byCo) {
  if (!risk || blocked || risk.blocks) return 0;
  if (typeof risk.penalty === 'number') return risk.penalty > 0 ? risk.penalty : 0;
  const c = byCo && byCo[risk.co];
  const card = c && c.risk;
  if (!card || card.term !== risk.term || typeof card.penalty !== 'number') return 0;
  return card.penalty > 0 ? card.penalty : 0;
}

// ---------- team screen: "Show my intel" ----------
// After the role card closes, the intel must be on screen. `intelTop` is the intel's top inside the scroll area,
// `scrollTop` and `viewH` the scroll area's position and visible height. Returns the scrollTop that brings the intel
// up (a little gap above it), or null when at least INTEL_SHOW_PX of it already shows.
export const INTEL_SHOW_PX = 160;
export function intelScroll(intelTop, scrollTop, viewH) {
  if (!Number.isFinite(intelTop) || !Number.isFinite(viewH) || viewH <= 0) return null;
  const st = Number.isFinite(scrollTop) ? scrollTop : 0;
  const shown = st + viewH - intelTop;
  if (shown >= Math.min(INTEL_SHOW_PX, viewH / 2) && intelTop >= st) return null;
  return Math.max(0, Math.round(intelTop - 8));
}

// ---------- change group ----------
// The move to group `asked` has landed when the view puts this phone in that group. Then the group picker closes,
// whichever reaches the phone first: the new view or the server's ok.
export function groupMoveDone(asked, view) {
  return asked != null && !!(view && view.me) && view.me.grp === asked;
}

// ---------- an offer to my team that ends without our vote ----------
// The sender made another deal, or took its offer back (it sent a newer one, or its group left). Without a word the
// Accept / Decline sheet just vanishes, even on a phone that already tapped Accept. Returns the toast text or null.
// prev: the incoming ballots ({id, from}) of the last deal-floor view; fresh: the log events new since that view
// (prev = [] when the log may have dropped some, so a gap is never read as "took back").
export function offerGoneLine(prev, v, fresh, nameOf) {
  if (!v || v.phase !== 'deal' || v.deal || !v.team || !v.team.co) return null;
  const mine = v.team.co;
  const log = (fresh || []).filter(Boolean);
  const ended = (e) => e.type === 'expired' && e.to === mine;
  const taken = log.find((e) => ended(e) && e.why === 'taken');
  if (taken) return nameOf(taken.from) + ' made another deal.';
  const left = log.find((e) => ended(e) && e.why === 'released');
  if (left) return nameOf(left.from) + ' took back its offer.';
  const open = new Set(((v.floor && v.floor.incoming) || []).map((b) => b && b.id));
  for (const p of prev || []) {
    if (!p || open.has(p.id)) continue;
    const told = log.some((e) => e.ballot === p.id || (e.from === p.from && e.to === mine && ['accepted', 'declined', 'expired'].includes(e.type)));
    if (!told) return nameOf(p.from) + ' took back its offer.';
  }
  return null;
}

// The deal-floor dock while the team's offer is out: no new offer until that one ends (yes, no or ran out), so the
// other team never loses an offer it may be accepting right then. f = view.floor.
export function offerDock(f) {
  f = f || {};
  if (f.canPropose === false) return { label: 'Your team is voting...', off: true, note: 'Wait for the vote to finish.' };
  if (f.pendingOut) return { label: 'Waiting for ' + (f.pendingOut.toName || 'them') + '...', off: true, note: null };
  return { label: 'Make an offer', off: false, note: null };
}
