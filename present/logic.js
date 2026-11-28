// THE DEAL FLOOR projector: small pure decisions, kept free of the DOM so tools/present-check.mjs can test them in Node.
// Nothing here shows text or facts to the room.

export const STALE_MS = 2 * 3600 * 1000;      // a saved game older than this is "old"
export const IDLE_MS = 20 * 60 * 1000;         // a room nobody touched for 20 min is not a mid-class refresh

// START with a saved room. info = the server's /info answer ({ step, bots, deals, players, idleMs }) or null when it
// could not be read (offline, a Wi-Fi sign-in page). saved = { room, key, at, bots?, step? } from localStorage.
// Returns 'resume' (quietly resume), 'ask' (show the Resume or New game question).
// o.bots: the "Practice with bots" button. With a saved room it always asks: quietly resuming could be a class lobby.
export function startChoice(info, saved, now, o = {}) {
  if (!saved) return 'new';
  if (o && o.bots) return 'ask';
  if (!info) return 'ask';                     // cannot tell: never resume silently
  const stale = !saved.at || now - saved.at > STALE_MS;
  if ((info.step || 0) > 0 || info.bots || stale || (info.deals || 0) > 0 || saved.practice) return 'ask';
  return 'resume';
}
// Which button the question highlights (Enter presses it). New game when the saved room looks like a rehearsal:
// practice bots now or earlier (the sticky saved.practice flag, set when bots were on) with no more real phones than
// a rehearsal has, a finished rehearsal (on the wrap; a finished class-sized room is resumed), old, idle for a
// while, or a small room with deals that has been quiet a few minutes (a two-phone rehearsal). Resume only for what
// looks like a refresh during class.
export const LAST_STEP = 8;
export const REHEARSAL_IDLE_MS = 2 * 60 * 1000;   // quiet this long with deals and only a few phones: a rehearsal
export const SMALL_ROOM = 4;                       // a class has 25-40 phones; a rehearsal has a few
export function choiceDefault(info, saved, now) {
  if (!saved) return 'new';
  const stale = !saved.at || now - saved.at > STALE_MS;
  if (stale) return 'new';
  // a practice room, or bots now, counts as a rehearsal only while few real phones are in it: more than a rehearsal
  // has (a class that pressed D, even for a moment) is a class room
  const cls = classSized(info, saved);
  if (saved.practice && !cls) return 'new';
  if (info) {
    if (info.bots && !cls && !saved.rehearsal) return 'new';
    // a finished class (on the Wrap) is resumed: a relaunch during the wrap talk must bring its wrap and ranking back
    if ((info.step || 0) >= LAST_STEP && !cls) return 'new';
    // quiet is not a rehearsal for a class-sized room: phones on the QR send nothing, so a class that joined and
    // waits (or a window closed and opened again) goes "idle" while every phone is still in it
    if (cls) return 'resume';
    if (typeof info.idleMs === 'number' && info.idleMs > IDLE_MS) return 'new';
    if ((info.deals || 0) > 0 && typeof info.idleMs === 'number' && info.idleMs > REHEARSAL_IDLE_MS
      && typeof info.players === 'number' && info.players <= SMALL_ROOM) return 'new';
    return 'resume';
  }
  // offline: only what this browser remembers
  if (saved.bots && !cls && !saved.rehearsal) return 'new';
  if ((saved.step || 0) >= LAST_STEP && !cls) return 'new';
  return 'resume';
}
// The saved record after a view: remembers bots, step, the real (non-bot) phones, and (sticky) whether practice bots
// were ever on in this room. real: realPlayers of the view (left as it was when not given).
export function savedAfter(saved, bots, step, now, real, rehearsal = false) {
  const out = { ...saved, at: now, bots: !!bots, step, practice: !!(saved.practice || (bots && !rehearsal)) };
  if (rehearsal) out.rehearsal = true;
  if (typeof real === 'number') out.real = real;
  return out;
}
// Real (non-bot) phones in a saved room. /info counts the bots too while they are on (bots off removes them), so
// then the count this page saved from its last view.
export function realCount(info, saved) {
  if (info && !info.bots && typeof info.players === 'number') return info.players;
  return saved && typeof saved.real === 'number' ? saved.real : 0;
}
// More real phones than a rehearsal has (SMALL_ROOM): a class, whatever the practice flag or the bots say.
export function classSized(info, saved) { return realCount(info, saved) > SMALL_ROOM; }
// What the Resume or New game card calls the room: a practice game only while it is not class-sized.
export function practiceLabel(info, saved) {
  if (saved?.rehearsal || classSized(info, saved)) return '';
  if ((info && info.bots) || (!info && saved && saved.bots)) return 'now';
  return saved && saved.practice ? 'before' : '';
}

// Real (non-bot) phones in a presenter view.
export function realPlayers(view) {
  if (!view || !Array.isArray(view.teams)) return 0;
  let n = 0;
  for (const t of view.teams) for (const m of (t.members || [])) if (!m.bot) n++;
  return n;
}

// The time-up buzzer: the server ends the window at endsAt and its step 4 view usually arrives before the projector's
// own countdown reaches 0. Buzz on that transition, unless the presenter ended the window by hand (pressAt within 4 s)
// or the window was paused or still had more than 2 s left.
// cutAt: when the presenter emptied the clock with a confirmed - (or resumed a paused clock with nothing left): the
// window then ends with time still on the last view, and it buzzes too.
export function buzzOnEnd(prev, view, now, presenterEndAt, lastBuzzAt, cutAt) {
  if (!prev || !view) return false;
  if (prev.phase !== 'deal' || view.phase !== 'reveal') return false;
  if (presenterEndAt && now - presenterEndAt < 4000) return false;
  if (lastBuzzAt && now - lastBuzzAt < 4000) return false;
  if (cutAt && now - cutAt < CUT_BUZZ_MS) return true;
  const t = prev.timer || {};
  if (t.paused || !t.endsAt) return false;
  const at = typeof view.now === 'number' ? view.now : now;
  return at >= t.endsAt - 2000;
}

// Is the deal between a and b blocked by regulators? Looks at the deal's score and at a 'blocked' event for the pair.
export function dealBlocked(view, a, b) {
  if (!view) return false;
  const same = (x) => (x.a === a && x.b === b) || (x.a === b && x.b === a);
  const d = (view.deals || []).find(same);
  if (d && d.score && d.score.blocked) return true;
  return (view.events || []).some((e) => e.type === 'blocked' && same(e));
}

// A send that failed on the way (no answer), as opposed to the server saying no.
export function transportFailed(r) {
  if (!r) return true;
  if (r.ok !== false) return false;
  return /no connection|closed|could not reach|something went wrong/i.test(r.reason || '') || !r.reason;
}

// The TEAM UP subtype for a kind ('Contract', 'Buy a stake', 'Joint venture'), or '' for BUY and MERGE.
export function kindSub(KINDS, k) {
  const l = KINDS && KINDS[k] ? KINDS[k].label : '';
  return l.startsWith('TEAM UP: ') ? l.slice(9) : '';
}

// Keyboard gate: one physical press is one action. A key held down (OS auto-repeat, or a clicker that sends keydown
// again without a keyup) is ignored until that key is released.
export function makeKeyGate() {
  const down = new Set();
  return {
    press(key, repeat) {
      const k = String(key).toLowerCase();
      if (repeat || down.has(k)) return false;
      down.add(k);
      return true;
    },
    release(key) { down.delete(String(key).toLowerCase()); },
    reset() { down.clear(); },
  };
}

// Text size that fits: largest of [max..min] (step 1) for which measure(size) <= width.
export function fitSize(measure, width, max, min) {
  for (let s = max; s > min; s--) if (measure(s) <= width) return s;
  return min;
}

/* ---------------- round 3 ---------------- */
// '-' cuts 30 s. With this little left (or less) the cut ends the window at once, so it needs a second press.
export const CUT_CONFIRM_MS = 35000;
export const CUT_BUZZ_MS = 6000;
export function cutNeedsConfirm(leftMs) { return typeof leftMs === 'number' && leftMs <= CUT_CONFIRM_MS; }

// Every group that has phones also has a company and a deal, and no vote or offer is still open: nothing more can
// happen in the window (until a late group joins), so → may end it with one press.
export function allDealt(view) {
  if (!view || view.phase !== 'deal' || !Array.isArray(view.teams)) return false;
  const active = view.teams.filter((t) => (t.size || 0) > 0 || (t.members || []).length > 0);
  if (!active.length) return false;
  if ((view.ballots || []).length || (view.offers || []).length) return false;
  return active.every((t) => t.co && t.deal);
}

// A second presenter page follows the one that drives. Signals are the server's 'reveal' events, which every page
// sees: a deal id (its stamp just played on the driving page) or 'all' (the driving page reached the ranking, or
// showed a screen's second beat). Returns what this page should do, or null:
//   { idx }  on the reveal step, move FORWARD to this card (order.length = the ranking)
//   { beat } on a screen with a second beat (hook, mirrors, drill), show it
// Only forward: a page that went back by itself is never pulled. evs = the fresh events of one view.
export const FOLLOW_SETTLE_MS = 1500;
export function followSignal(evs, step, orderIds, idx, sinceStepMs, sinceLocalMs) {
  if (!Array.isArray(evs) || sinceStepMs < FOLLOW_SETTLE_MS || sinceLocalMs < FOLLOW_SETTLE_MS) return null;
  const rv = evs.filter((e) => e && e.type === 'reveal' && e.deal);
  if (!rv.length) return null;
  if (step === 4) {
    let to = -1;
    for (const e of rv) to = Math.max(to, e.deal === 'all' ? orderIds.length : orderIds.indexOf(e.deal));
    return to > idx ? { idx: to } : null;
  }
  if (BEAT_STEPS.includes(step) && rv.some((e) => e.deal === 'all')) return { beat: true };
  return null;
}
export const BEAT_STEPS = [1, 5, 6, 7];

// The projector moved to a new step and is still telling the server. Keep following its own step (not the server's
// old one) until that write is answered; after that, 2.5 s of grace for the view to catch up.
export function keepPending(pendingStep, pendingAt, now, viewStep, syncStep) {
  if (pendingStep === null || pendingStep === undefined) return false;
  if (viewStep === pendingStep) return false;
  if (syncStep === pendingStep) return true;
  return now - pendingAt <= 2500;
}

// Practice bots asked for at START: switch them on only in a room with no real phones. A resumed class keeps its
// D-key confirm. Returns 'send', 'refuse' (real players here) or 'none' (bots already on, or not wanted).
export function autoBots(view, want) {
  if (!want || !view || !view.bots) return 'none';
  if (view.bots.on) return 'none';
  return realPlayers(view) > 0 ? 'refuse' : 'send';
}

// The toast when a new room could not be made: the server's own words ("Too many new games. Try again in a while.",
// "No connection..." from shared/client.js), else the general one. A timeout has no words for the screen.
export function startFailText(e) {
  const r = e && typeof e.reason === 'string' ? e.reason.trim() : '';
  return r && r !== 'timeout' ? r : 'Could not start a room. Is the server up?';
}

// A promise with a deadline: rejects with an Error('timeout') when it has not settled in ms.
export function deadline(p, ms) {
  let t = null;
  return Promise.race([
    Promise.resolve(p).finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('timeout'), { reason: 'timeout' })), ms); }),
  ]);
}

// The wrap's numbers from the server summary; sig changes when anything shown changes.
export function wrapNums(sum, benchDefault) {
  const s = sum || {};
  const fr = s.total ? Math.round((s.failureRate || 0) * 100) : null;
  const bench = Math.round(((s.benchmark != null ? s.benchmark : benchDefault) || 0.7) * 100);
  const c = s.counts || {};
  const counts = { success: c.success || 0, meh: c.meh || 0, failed: c.failed || 0 };
  return { fr, bench, counts, sig: [fr, bench, counts.success, counts.meh, counts.failed].join(',') };
}

/* ---------------- round 4 ---------------- */
// A reflex double press. The press that changed the step (or put a new reveal card up) is the one that counts: a →
// this soon after it is ignored, so a nervous double tap never skips the build of the card it just opened.
export const STEP_GUARD_MS = 650;    // after this page's own key changed the step
export const CARD_GUARD_MS = 900;    // after a reveal card was put up (by a key, the server's final list, or ←)
export function pressTooSoon(now, navStepAt, cardAt, step) {
  if (navStepAt && now - navStepAt < STEP_GUARD_MS) return true;
  return step === 4 && !!cardAt && now - cardAt < CARD_GUARD_MS;
}

// "Every group has a deal, press → to reveal" (the gold label, the hint, the toast, and → with no second press).
// Not in the first two minutes of the window (a group may still be scanning the QR), and never while practice bots
// play (a rehearsal runs the full clock). Before that, → is the usual "End window" that asks twice.
export const EARLY_REVEAL_MS = 180000;
export function revealReady(view, leftMs, practice) {
  if (practice || !allDealt(view)) return false;
  return typeof leftMs === 'number' && leftMs > 5000 && leftMs <= EARLY_REVEAL_MS;
}

// The reveal's sum, so the numbers on the card add up to the deal score:
//   FIT x share (the deal kind keeps that much of the fit) = kept, minus PRICE, minus each risk = score.
// kept comes from the engine's own numbers (score + price + penalties), so the sum is exact; mult is CONFIG.share.
// A blocked deal keeps nothing (x0) and its regulator card carries the whole blocked score.
export function revealMath(s) {
  const sc = s || {};
  const value = typeof sc.value === 'number' ? sc.value : 0;
  const risks = Array.isArray(sc.risks) ? sc.risks : [];
  const fit = sc.fit || 0;
  if (sc.blocked) {
    let left = Math.max(0, -value);
    const pens = risks.map((r) => { const p = r && r.blocks ? left : (r && r.penalty) || 0; if (r && r.blocks) left = 0; return p; });
    const sum = pens.reduce((a, b) => a + b, 0);
    return { fit, mult: '0', kept: value + sum, cost: 0, pens, value };
  }
  const cost = sc.cost > 0 ? sc.cost : 0;
  const pens = risks.map((r) => (r && r.penalty) || 0);
  const kept = value + cost + pens.reduce((a, b) => a + b, 0);
  const mult = typeof sc.share === 'number' && Number.isFinite(sc.share) ? String(Math.round(sc.share * 100) / 100) : null;
  return { fit, mult, kept, cost, pens, value };
}

// The card for a deal that hit no risk but still lost value: the price sank it. A BUY or a stake paid too much for
// what it got: the video's word, Overpayment (TERMS). A joint venture's price is its setup cost (SPEC section 2). A MERGE
// pays no premium: its price is combining (Integration challenges, TERMS).
// fit (optional): the deal's fit. With no fit at all there was nothing to gain, so the reason is the video's
// Strategic misalignment (TERMS), not the price: it sits under "Nothing fit."
export function priceCard(kind, TERMS, fit) {
  if (typeof fit === 'number' && fit <= 0) return { label: (TERMS && TERMS.misalign) || 'Strategic misalignment', text: 'No fit. Nothing to gain for the price.' };
  if (kind === 'buy' || kind === 'stake') return { label: (TERMS && TERMS.overpay) || 'Overpayment', text: 'The price was more than the fit.' };
  if (kind === 'jv') return { label: 'Price too high', text: 'Setup costs were more than the fit.' };
  if (kind === 'merge') return { label: (TERMS && TERMS.integration) || 'Integration challenges', text: 'Combining cost more than the fit.' };
  return { label: 'Price too high', text: 'The price was more than the fit.' };
}

// The deal list changed under the reveal (the manual panel, or the final list after the 4 s wait): which card to show.
// A page on the ranking stays on it; a card still in the list keeps it on screen; otherwise the nearest card is drawn.
// An empty old list was never a ranking anyone saw, so it starts at card 1 of the new list.
export function keepCardIdx(oldIds, newIds, idx) {
  if (oldIds.length > 0 && idx >= oldIds.length) return { idx: newIds.length, render: true };
  const at = idx < oldIds.length ? newIds.indexOf(oldIds[idx]) : -1;
  if (at >= 0) return { idx: at, render: false };
  return { idx: Math.min(idx, newIds.length), render: true };
}

// Only the room service's own 404 ("No such room.") means a game is gone. A proxy or Wi-Fi page, the worker's other
// 404s, a 500 or a body that cannot be read: "could not tell", never "gone".
export const NO_ROOM = 'No such room.';
export function roomGoneReply(status, body) { return status === 404 && !!body && body.reason === NO_ROOM; }
// A presenter key moved aside when its room looked gone: START may bring it back for this long if the room answers.
export function backupUsable(bk, now) {
  return !!(bk && bk.room && bk.key && typeof bk.goneAt === 'number' && now - bk.goneAt >= 0 && now - bk.goneAt < STALE_MS);
}

// The drill's facts take turns beside the task line, at most two lines each. A fact too long for two lines takes its
// turn one sentence at a time (the same words from data.js, in order). fits(text) says whether text fits two lines.
export function factChunks(facts, fits) {
  const out = [];
  for (const f of facts || []) {
    if (!f) continue;
    if (fits(f)) { out.push(f); continue; }
    const parts = String(f).split(/(?<=[.!?])\s+(?=[A-Z0-9$])/).filter(Boolean);
    out.push(...(parts.length ? parts : [f]));
  }
  return out;
}

// The desktop shortcut's class start (/present?go=1) with a saved room. info as in startChoice (null: cannot tell,
// { exists:false }: gone). 'new' = a fresh room with no question (nothing saved, gone, or a rehearsal by
// choiceDefault). 'resume' = the same room quietly: only a room still on the Join step with no deals (a relaunch
// while students scan). 'ask' = the Resume or New game card (choiceDefault picks the gold button): a room past Join
// or with deals, so the shortcut never drops the class into a game that is already running.
export function goChoice(info, saved, now) {
  if (!saved) return 'new';
  if (info && (info.exists === false || info.ended)) return 'new';
  if (choiceDefault(info, saved, now) === 'new') return 'new';
  const step = info ? (info.step || 0) : (saved.step || 0);
  if (step > 0 || (info && (info.deals || 0) > 0)) return 'ask';
  return 'resume';
}
// The Practice shortcut puts a class room it replaces aside (the class key). A class room: not practice and no
// bots, or class-sized whatever happened (a class that pressed D still is one).
export function isClassRoom(saved, now) {
  if (!(saved && saved.room && saved.key && saved.at && now - saved.at <= STALE_MS)) return false;
  return (!saved.practice && (!saved.bots || saved.rehearsal)) || classSized(null, saved);
}
// START and the class shortcut, with a class room set aside: what to do with it before choosing.
//   'drop'  forget it (broken, old, already the saved room, gone, or no longer live)
//   'keep'  leave it aside (the saved room is a class room itself)
//   'check' read its /info first (stashInfo undefined: not read yet)
//   'use'   it answers and still looks live: it is the saved room again
//   'ask'   it could not be checked (Wi-Fi): it is the saved room again, and the card asks (never a silent new room)
export function classStash(saved, stash, stashInfo, now) {
  if (!stash || !stash.room || !stash.key || !stash.at || now - stash.at > STALE_MS) return 'drop';
  if (saved && saved.room === stash.room) return 'drop';
  if (isClassRoom(saved, now)) return 'keep';
  if (stashInfo === undefined) return 'check';
  if (stashInfo && stashInfo.exists === false) return 'drop';
  if (!stashInfo || !stashInfo.ok) return 'ask';
  return goChoice(stashInfo, stash, now) !== 'new' ? 'use' : 'drop';
}
export function classStashUse(saved, stash, stashInfo, now) {
  return classStash(saved, stash, stashInfo === undefined ? null : stashInfo, now) === 'use';
}

// The presenter's keys move the game only once the room is live on this page (connected, with its first view).
// Before that a step would never reach the server and the projector would snap back to Join.
export function canNavigate(isDemo, conn, view) { return !!isDemo || (!!conn && !!view); }

/* ---------------- round 5 ---------------- */
// A "press again" prompt (end the window, reopen it, leave the drill, bots into a class, the last 30 s cut). Only a
// deliberate second press confirms: one that lands within CONFIRM_GAP_MS of the press before it (a nervous double
// tap, a bouncing clicker) is ignored and keeps the prompt armed, counting from that press, so a burst never confirms.
// Returns 'confirm', 'arm' (first press: show the prompt) or 'wait' (too soon: the prompt stays up).
// The prompt stays armed (and on screen) for CONFIRM_MS: long enough to read it aloud and then press.
export const CONFIRM_MS = 6000;
export const CONFIRM_GAP_MS = 600;
export function confirmPress(what, armedWhat, armedAt, now) {
  if (!armedWhat || armedWhat !== what || now - armedAt >= CONFIRM_MS) return 'arm';
  if (now - armedAt < CONFIRM_GAP_MS) return 'wait';
  return 'confirm';
}

// The presenter ended a live window: the projector holds "TIME! Counting the deals..." until the server's view says
// the window closed (phase 'reveal'), so card 1 is always drawn from the final deal list, never from a list phones may
// still add to. Past HOLD_SLOW_MS the hold only adds "Waiting for the game server..." (← still goes back).
export const HOLD_SLOW_MS = 4000;
export function holdSlow(holdAt, now) { return !!holdAt && now - holdAt > HOLD_SLOW_MS; }

// A clean TEAM UP card (no risk hit): name the risk this pair dodged, the biggest one a BUY (else a MERGE) of the same
// pair takes. One line on the green card. alt = { buy, merge }: the engine's scoreDeal of the same pair as that kind
// (build it with dodgeAlts below: only the BUY and MERGE the game allows). terms: data.js TERMS. '' when nothing was dodged (or the deal is a BUY or MERGE,
// or it did hit a risk).
// A BUY (or MERGE) the regulators would block is the dodge itself: an alliance needs no antitrust approval.
export function dodgedText(kind, risks, alt, terms) {
  if (kind === 'buy' || kind === 'merge' || (risks && risks.length) || !alt || !terms) return '';
  for (const k of ['buy', 'merge']) {
    if (alt[k] && alt[k].blocked && terms.regulatory) return 'Dodged: ' + terms.regulatory + ' (a ' + k.toUpperCase() + ' is blocked).';
  }
  for (const k of ['buy', 'merge']) {
    const sc = alt[k];
    if (!sc || sc.blocked) continue;
    const top = (sc.risks || []).filter((r) => terms[r.term]).sort((x, y) => (y.penalty || 0) - (x.penalty || 0))[0];
    if (top) return 'Dodged: ' + terms[top.term] + ' (a ' + k.toUpperCase() + ' takes it).';
  }
  return '';
}

// D with real phones in the room: bots join real teams and reshuffle their roles, so they may come ON only on the
// Join screen (step 0), before any deal. OFF is always allowed. With no real phones (a solo rehearsal) D works anywhere.
export function botsRefused(botsOn, realPlayers, step) {
  return !botsOn && realPlayers > 0 && step !== 0;
}

// A relaunch (or a second page) landing on the reveal step: the card on screen is the last one the server lists as
// revealed (a card is listed once its stamp played). With every deal listed it is still the last card, never the
// Ranking: the server cannot tell "last card stamped" from "Ranking up", and skipping the card being discussed costs
// more than one extra press of the right arrow to reach the Ranking.
export function resumeRevealIdx(revealed, total) {
  return Math.max(0, Math.min(revealed || 0, total || 0) - 1);
}

// The alt for dodgedText: only deals the game allows for this pair (E: shared/engine.js, data: shared/data.js).
// The BUY goes the legal way round (the bigger company buys: canBuy), whoever proposed the TEAM UP; the MERGE only
// when the two are close enough in size (canMerge). A startup + giant TEAM UP is never told "a MERGE takes it".
export function dodgeAlts(E, data, a, b) {
  const co = (id) => ((data && data.COMPANIES) || []).find((c) => c.id === id);
  const A = co(a);
  const B = co(b);
  if (!E || !A || !B) return null;
  const score = (x, y, kind) => { try { return E.scoreDeal(data, { a: x, b: y, kind }); } catch (e) { return null; } };
  const buy = E.canBuy(A, B, data) ? score(a, b, 'buy') : E.canBuy(B, A, data) ? score(b, a, 'buy') : null;
  const merge = E.canMerge(A, B, data) ? score(a, b, 'merge') : null;
  return { buy, merge };
}

// A risk on the reveal whose company the OTHER side's Due Diligence lead had checked (the engine's r.known): the
// group found it and took it knowingly. label: the engine's KNOWN_DILIGENCE_LABEL ('Due Diligence found it'). The
// "Poor due diligence" card already carries that label as its title, so it gets no second line.
export function knownText(r, d, label) {
  if (!r || !r.known || !label || r.label === label) return '';
  const g = !d ? null : r.co === d.a ? d.gb : r.co === d.b ? d.ga : null;
  return (g != null ? 'Group ' + g + "'s " : '') + label + '.';
}
