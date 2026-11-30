// THE DEAL FLOOR: projector core (v2). Start flow, live connection, navigation, keys, audio cues, connection/pause states,
// manual panel, practice bots, ?demo=N. The game itself lives in the Durable Object; this page only draws it.
import { cases } from '../shared/cold-open.js';
import {
  S, $, $$, esc, gsap, safe, lsGet, lsSet, E, DATA, COMPANIES, KINDS, byId, nameOf, kindShort, kindLabel, LAST_STEP, STEP_PHASE,
  sceneLater, clearSceneTimers, demo, animDemo, seekT, revealOrder, rankingRows, nowMs, fmtTime, timeLeftMs, joinUrl, shortUrl, groupLabel, rand, clamp, CONFIG, hostHtml,
} from './common.js';
import { loadManifests, installImageHooks, applyBackgrounds, sweepImages, markArt, motionUrl } from './art.js';
import { sound, loadAudio, STEP_MUSIC } from './sound.js';
import { screens, stopTl, finishTl, finishTlQuiet, tlBusy, tlProgress, tileXY, drawQR } from './screens.js';
import { bonusOpen, setupBonus, updateBonus, leaveBonus } from './bonus.js';
import * as FX from './fx.js';
import {
  STALE_MS, startChoice, choiceDefault, realPlayers, buzzOnEnd, transportFailed, makeKeyGate, savedAfter,
  cutNeedsConfirm, followSignal, keepPending, autoBots, deadline, BEAT_STEPS,
  pressTooSoon, revealReady, keepCardIdx, roomGoneReply, backupUsable, goChoice, isClassRoom, classStash,
  practiceLabel, canNavigate, startFailText, confirmPress, CONFIRM_MS, holdSlow, resumeRevealIdx, botsRefused,
} from './logic.js';

S.actions = {};
// The phone page on the same origin uses 'df-room' for its own last room code, so the presenter keeps its
// {room, key} under its own name (an old copy under 'df-room' is moved over once, in migrateSaved()).
const ROOM_KEY = 'df-present-room';
const OLD_ROOM_KEY = 'df-room';
// A room that looked gone is not forgotten: its {room, key} moves here, and START brings it back if it still answers.
const BACKUP_KEY = 'df-present-room-old';
// The Practice shortcut sets a live class room aside here, so the class shortcut can bring it back (goStart).
const CLASS_KEY = 'df-present-class';
// Two shortcut windows starting at once take turns here (startLock), so they share one room.
const LOCK_KEY = 'df-present-start-lock';
const STEP_NAMES = ['Join', 'The rules', 'The rules', 'Deal floor', 'Reveal', 'Real life 1', 'Real life 2', 'Exam drill', 'Wrap'];
let lastEv = 0;
let lastGen = null;
let manualOpen = false;
let manualMode = 'claim';
let manualSel = [];
let manualGrp = 1;
let wantBots = false;
let pendingStep = null;
let pendingAt = 0;
let confirmAt = 0;
let confirmWhat = '';
let lastSec = null;
let buzzed = false;
let connTimer = null;
let upOnce = false;
const revealSent = new Map();   // deal id -> when the presenter last asked the server to reveal it
let savedTouchAt = 0;
let choosing = null;            // the resume-or-new choice on the start screen: { r, info, o, def, at }
// a desktop-shortcut start (?go=1) still on its way (art, sound, the room check): START, Practice and New game wait
// for it, so a key pressed while the page loads can never open another room (goStart clears it)
const shortcutLaunch = new URLSearchParams(location.search).get('go') === '1';
let goPending = shortcutLaunch && demo === null;
let fillOnNext = true;
let ending = null;  // waiting for startup, closing the room, or exited
let revealingDrill = false;
const keyGate = makeKeyGate();  // one physical press = one action (held keys and clicker repeats are ignored)
let presenterEndAt = 0;         // when the presenter ended the deal window by hand (no buzzer then)
let lastBuzzAt = 0;
let skipAt = 0;                 // when a press only finished a running animation
const wantRevealed = new Set(); // deals whose stamp has played: the server must list them as revealed
let stepSync = null;            // { n, tries, at }: a step the server has not confirmed yet
let joinOpen = false;           // J: the big join card over any step
let lastHint = '';
let sweepTick = 0;
let cutAt = 0;                  // when a confirmed - (or P on an empty paused clock) ended the window: it buzzes
let stepAt = 0;                 // when this page last changed step
let localStepSince = 0;         // server time at local navigation, for older events arriving on a revisit
let navAt = 0;                  // when this page's own → or ← last ran (a follower is never pulled right after)
let allDealtSaid = false;       // the "every group has a deal" toast, once per window
let navStepAt = 0;              // when this page's own key last changed the step (a reflex second → is ignored)
let cardAt = 0;                 // when a reveal card (or the ranking) was last put up

/* ---------------- stage ---------------- */
function fit() {
  const s = Math.min(innerWidth / 1280, innerHeight / 720);
  const x = (innerWidth - 1280 * s) / 2;
  const y = (innerHeight - 720 * s) / 2;
  $('#stage').style.transform = `translate(${x}px,${y}px) scale(${s})`;
}
let toastTimer = null;
function toast(t, ms = 1700) {
  const el = $('#toast');
  el.textContent = t;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}
function toastOff() { clearTimeout(toastTimer); $('#toast').classList.remove('on'); }
function dust() {
  const bg = $('#bg');
  for (let i = 0; i < 28; i++) {
    const d = document.createElement('i');
    d.className = 'dust';
    d.style.cssText = `left:${rand(0, 100)}%;--s:${rand(3, 8).toFixed(1)}px;--d:${rand(14, 30).toFixed(1)}s;--dl:${(-rand(0, 30)).toFixed(1)}s;--o:${rand(0.25, 0.7).toFixed(2)};--dx:${rand(-60, 60).toFixed(0)}px`;
    bg.appendChild(d);
  }
}
function setScene() {
  $('#stage').classList.toggle('sc-reveal', [4, 5, 6, 8].includes(S.step));
}

/* ---------------- hints and corners ---------------- */
function drillIntro() {
  return S.step === 7 && (S.view?.drill?.stage === 'intro' || (demo === null && S.view?.phase !== 'drill'));
}
function nextLabel() {
  if (drillIntro()) return 'Open QR and voting';
  const n = revealOrder().length;
  if (endArmed() && S.view && S.view.phase === 'deal') return 'again: end now';
  if (S.step === 4 && S.revealHold) return '';
  if (S.step === 4 && tlBusy()) return S.revealIdx < n ? 'Skip to result' : 'Show all';
  // the first → finishes a build that is less than 70% done: say so (the press then flashes this hint)
  if (S.step !== 4 && tlBusy() && tlProgress() < buildPass()) return 'Show all';
  const sc = screens[S.step];
  const beat = sc && sc.beatLabel ? safe(() => sc.beatLabel(), '') : '';
  if (beat) return beat;
  if (S.step === 7 && !S.view?.drill?.revealed) return 'Reveal real-world choice';
  switch (S.step) {
    case 1: return STEP_NAMES[3];
    case 3: return earlyReveal() ? 'Reveal now' : 'End window';
    case 4: return S.revealIdx < n ? (S.revealIdx + 1 < n ? 'Next deal' : 'Ranking') : 'Real life';
    case 8: return '';             // the last screen: → does nothing, so no → hint
    default: return STEP_NAMES[S.step + 1];
  }
}
const BUILD_PASS = 0.7;           // a → during a build that is this far along moves on instead of only finishing it
const buildPass = () => { const sc = screens[S.step]; return sc && sc.buildPass != null ? sc.buildPass : BUILD_PASS; };
const botsOn = () => !!(S.view && S.view.bots && S.view.bots.on);
// a practice room (bots on) runs the full clock: no early "Every group has a deal" (demo pages always carry bots)
const practice = () => botsOn() && demo === null;
const earlyReveal = (view = S.view) => revealReady(view, timeLeftMs(), practice());
const JOIN_STEPS = [1, 2, 3, 7];   // joining (or the drill) is still open and the big QR is gone
function hintHtml() {
  if (!S.started) return '';
  const k = (key, label) => `<span><kbd>${key}</kbd>${label}</span>`;
  if (!S.hintsOn) return '<span class="hshow"><kbd>H</kbd>keys</span>';
  const nl = nextLabel();
  const parts = [];
  if (nl) parts.push(`<span class="next"><kbd>→</kbd>${esc(nl)}</span>`);
  if (S.step > 0) parts.push(k('←', 'back'));
  if (S.step === 3) parts.push(k('P', 'pause'), k('+/−', '30s'));
  if (joinOpen) parts.push(k('J', 'close'));
  else if (JOIN_STEPS.includes(S.step) && !drillIntro() && demo === null) parts.push(k('J', 'join'));
  // bots: offered on the join screen; later only as the way to turn them off
  if (S.step === 0 || botsOn()) parts.push(k('D', botsOn() ? 'bots off' : 'bots'));
  parts.push(k('M', 'manual'), k('V', 'sound'), k('F', 'full'), k('H', 'hide'));
  return parts.join('');
}
function hints() {
  const html = hintHtml();
  if (html !== lastHint) $('#hint').innerHTML = html;
  lastHint = html;
}
// the press only finished the build: pulse the gold → hint so the presenter sees why nothing moved
function flashHint() {
  const el = $('#hint .next');
  const g = gsap();
  if (el && g) g.fromTo(el, { scale: 1.35 }, { scale: 1, duration: 0.45, ease: 'back.out(3)' });
}
function corners() {
  const l = $('#corner-l');
  $('#endGame').disabled = !!ending;
  $('#rehearsalFill').hidden = !canFillRehearsal();
  updateBonus();
  if (!S.started) { delete l.dataset.content; l.replaceChildren(); return; }
  const bots = botsOn();
  // step 0 shows the QR, steps 1-3 a big join line of their own
  // (the code only: a long online address ran under the key hints; J shows the big QR and the link)
  const join = demo !== null ? '<b class="demo">DEMO</b>' : ([0, 1, 2, 3].includes(S.step) || drillIntro()) ? '' : `Join <b>${esc(S.room || '')}</b>`;
  const html = join + (bots ? (S.view?.bots?.rehearsal ? ' <b class="prac">BOT TEAMS</b>' : ' <b class="prac">PRACTICE</b>') : '') + (sound.muted ? ' <b class="mute">MUTED</b>' : '') + ` <span class="stepn">${S.step}/${LAST_STEP}</span>`;
  if (l.dataset.content !== html) { l.dataset.content = html; l.innerHTML = html; }
}
function canFillRehearsal() {
  if (demo !== null || !S.started || S.step !== 0 || !Array.isArray(S.view?.teams) || S.view.bots?.on || S.view.bots?.rehearsal) return false;
  const teams = S.view.teams.filter((team) => team.co && team.members.some((m) => !m.bot && m.connected));
  return teams.length === 2 && realPlayers(S.view) === 2;
}
function banner() {
  const b = $('#banner');
  let msg = '';
  if (S.started && demo === null) {
    // only after loading the game's code really failed: while it loads, the normal "Connecting..." rule applies
    if (!S.client && S.clientFailed) msg = 'Cannot reach the game server. Check the Wi-Fi.';
    else if (!S.client) msg = S.connectingFor > 5000 ? 'Connecting...' : '';
    else if (S.gone) msg = 'This game expired. Press START for a new one.';
    else if (S.status === 'reconnecting') msg = 'Reconnecting... the game is safe.';
    else if (S.status === 'connecting' && S.connectingFor > 5000) msg = 'Connecting...';
    if (!msg && S.status !== 'up' && S.connectingFor > 12000 && !upOnce) msg = 'No answer. Reload and press New game.';
    if (!msg && stepSync && (stepSync.tries > 0 || Date.now() - stepSync.at > 3000)) msg = 'Syncing with the phones...';
  }
  if (b.textContent !== msg) b.textContent = msg;
  b.hidden = !msg;
}

/* ---------------- admin / actions ---------------- */
async function admin(msg, successMessage) {
  if (demo !== null || !S.conn) { toast('Demo: no server'); return { ok: false }; }
  const visit = sceneVisit;
  const conn = S.conn;
  const current = () => visit === sceneVisit && S.conn === conn;
  try {
    const r = await conn.admin(msg);
    if (current()) {
      if (r?.ok === false && r.reason) toast(r.reason);
      else if (r?.ok && successMessage) toast(successMessage);
    }
    return r || { ok: true };
  } catch (e) { if (current()) toast('Could not reach the game'); return { ok: false }; }
}
S.actions.admin = admin;
// Only the server's list says a deal is revealed. A send in flight is not repeated (for at most 4 s); once the
// server answers, ok or not, it is forgotten, so the next view or the ranking sweep asks again if the server's
// list still lacks it (a failed send, or the list cleared by stepping back into the reveal).
S.actions.reveal = (id) => {
  if (demo !== null || !id) return;
  if (S.view && (S.view.revealed || []).includes(id)) return;
  const previous = revealSent.get(id);
  if (previous && Date.now() - previous.at < 4000) return;
  const request = { at: Date.now() };
  revealSent.set(id, request);
  wantRevealed.add(id);
  admin({ op: 'reveal', deal: id }).then(() => {
    if (revealSent.get(id) === request) revealSent.delete(id);
  });
};
// A second presenter page follows this one through the server's 'reveal' events (see followSignal in logic.js):
// 'all' when this page reaches the ranking or shows a screen's second beat. Silent: nothing to tell the presenter.
// On those steps the phones' screens do not depend on the reveal list, and the ranking reveals every deal anyway.
function followMark() {
  if (demo !== null || !S.conn) return;
  if (S.step !== 4 && !BEAT_STEPS.includes(S.step)) return;
  try { const p = S.conn.admin({ op: 'reveal', deal: 'all' }); if (p && p.catch) p.catch(() => {}); } catch (e) { /* best effort */ }
}
S.actions.rankShown = followMark;
// Every deal the presenter has already moved past on the reveal step must be revealed on the server (it clears its
// list when the phase comes back to reveal, for example after stepping back from a mirror).
function revealSweep() {
  if (demo !== null || S.step !== 4 || !S.view || S.view.phase !== 'reveal') return;
  const order = revealOrder();
  // every deal moved past, plus the one on screen once its stamp played (a failed send is asked again here)
  order.forEach((d, i) => { if (d && d.id && (i < S.revealIdx || wantRevealed.has(d.id))) S.actions.reveal(d.id); });
}
// D: practice bots. Turning them ON while real phones are in the room puts bots on real teams (they vote and deal),
// so that works only on the Join screen and takes a second press there. Turning them off is always one press.
S.actions.bots = () => {
  if (demo !== null) { toast('Demo: no server'); return; }
  if (botsRefused(botsOn(), realPlayers(S.view), S.step)) { toast('Bots only on the Join screen.'); return; }
  if (!botsOn() && realPlayers(S.view) > 0 && !confirmTwice('bots', 'Real players here. Press D again to add bots to their teams.')) return;
  // send the wanted state, not a toggle: a retried or late D can never flip bots back
  const on = !botsOn();
  admin({ op: 'bots', on, groups: 5 }, on ? 'Practice ON: bots joining' : 'Practice off');
};

/* ---------------- navigation ---------------- */
let mountDone = false;           // the next render shows a screen already seen (reached by ←): build finished at once
function drawColdCounts(entries, counts, round, animate) {
  // Leave headroom so another vote for the leader still visibly moves its bar.
  const scale = 2 + Math.max(...entries.map(([key]) => counts[key] || 0));
  for (const [key] of entries) {
    const number = $('#n-' + key);
    const bar = $('#bar-' + key);
    const n = counts[key] || 0;
    const delta = n - Number(number.textContent);
    if (number.textContent !== String(n)) number.textContent = n;
    bar.style.width = (100 * n / scale) + '%';
    if (!animate || !delta || matchMedia('(prefers-reduced-motion: reduce)').matches) continue;
    const mark = bar.firstElementChild;
    mark.textContent = delta > 0 ? '+' + delta : String(delta);
    // Bursts update the visible badge in place. Repeated snapshots leave it alone.
    if (mark.getAnimations().length) continue;
    const distance = delta > 0 ? -18 : 18;
    const from = round === 0 ? 'translateX(' + distance + 'px)' : 'translateY(' + distance + 'px)';
    mark.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none', offset: .3 },
      { opacity: 1, offset: .72 }, { opacity: 0 }], { duration: 820, easing: 'ease-out' });
  }
}
// Run before mounting the incoming scene. Callbacks on the old timeline must never
// finish its reveal or spawn effects on the persistent projector layers.
let sceneVisit = 0;
function leaveScene() {
  sceneVisit++;
  clearSceneTimers();
  stopTl();
  const g = gsap();
  if (g) {
    g.killTweensOf($$('#screen, #screen *, #fx *, #wipe'));
    if ($('#screen').style.transform) g.set('#screen', { clearProps: 'transform' });
    $('#wipe').style.opacity = '0';
  }
  for (const video of $$('#screen video')) video.pause();
  FX.clearEffects();
  toastOff();
  $('#toast').textContent = '';
  confirmWhat = '';
}
function renderCold(cold) {
  const area = $('#screen');
  const stage = cold?.stage;
  const c = cases[cold?.scenario];
  document.body.classList.add('cold-active');
  coldControls();
  sound.music(null);
  const key = c ? stage : 'connecting';
  if (area.dataset.cold !== key) {
    leaveScene();
    leaveBonus();
    if (manualOpen) toggleManual();
    if (joinOpen) setJoin(false);
    if (key !== 'hold') $('#start').hidden = true;
  }
  if (!c) {
    if (area.dataset.cold === key) return;
    area.dataset.cold = key;
    area.innerHTML = '<section class="cold-board">Connecting to the room...</section>';
    return;
  }
  if (stage === 'hold') {
    if (area.dataset.cold === stage) return;
    area.dataset.cold = stage;
    area.replaceChildren();
    const title = $('#start');
    gsap()?.killTweensOf(title);
    title.style.opacity = '1';
    title.style.transform = 'none';
    title.classList.remove('opening','go');
    title.classList.add('after-story');
    document.documentElement.classList.remove('go1');
    $('#opening').hidden = true;
    title.hidden = false;
    return;
  }
  const vote = stage === 'vote1' || stage === 'vote2';
  const rows = cold.counts || [];
  const round = stage.endsWith('2') ? 1 : 0;
  const counts = rows[round] || {};
  const entries = Object.entries(c.choices);
  const total = Object.values(counts).reduce((a,b)=>a+b,0);
  const entering = area.dataset.cold !== stage;
  if (entering) {
    area.dataset.cold = stage;
    const titles = {vote1:'Opening vote',results1:'The opening call',evidence:'The pilot offer',vote2:'Vote after the offer',results2:'The second call',comparison:'What changed?'};
    let content;
    if (vote) {
      content = `<div class="poll-layout"><div class="poll-join"><div id="coldQR"></div>
        <p>Scan to vote</p><a id="pollUrl" target="_blank" rel="noopener"></a></div>
        <div><strong id="coldTime"></strong> &middot; <strong id="coldTotal"></strong>
        ${entries.map(([key,name]) => `<div class="poll-row">${esc(name)} <b id="n-${key}"></b>
          <div class="poll-track" aria-hidden="true"><i id="bar-${key}"><span class="vote-change"></span></i></div></div>`).join('')}</div></div>`;
    } else if (stage.startsWith('results')) {
      content = '<p class="poll-ended">Voting ended</p>' + (total ? '<div class="podium-floor">' + entries.sort(([a],[b])=>(counts[b] || 0)-(counts[a] || 0)).map(([key,name])=>{
        const n = counts[key] || 0;
        const rank = 1 + entries.filter(([id]) => (counts[id] || 0) > n).length;
        const place = ['First','Second','Third'][rank-1];
        const tied = entries.filter(([id]) => (counts[id] || 0) === n).length > 1;
        return `<p class="podium" data-rank="${rank}" style="--rank:${rank}"><b>${place}${tied ? ' (tie)' : ''}</b> ${esc(name)}<span>${n} ${n === 1 ? 'vote' : 'votes'}</span></p>`;
      }).join('') + '</div>' : '<p>No votes this round.</p>');
    } else if (stage === 'comparison') {
      content = '<table><thead><tr><th>Deal</th><th>Before</th><th>After</th></tr></thead><tbody>'+entries.map(([key,name], i)=>`<tr style="--row:${i}"><th scope="row">${esc(name)}</th><td><span>${rows[0]?.[key] || 0}</span></td><td><span>${rows[1]?.[key] || 0}</span></td></tr>`).join('')+'</tbody></table><p>'+debrief+'</p>';
    } else {
      content = '<div class="pilot-photo" role="img" aria-label="Market Row endcap"><span aria-hidden="true">&#128270; Insight</span></div><p>'+c.fact+'</p>';
    }
    area.innerHTML = `<section class="cold-board" data-phase="${stage}"><h1>${titles[stage]}</h1>${content}</section>`;
    if (vote) {
      const url = joinUrl();
      $('#pollUrl').href = url;
      $('#pollUrl').textContent = url;
      drawQR('#coldQR', url, 250);
    }
  }
  if (vote) {
    const animate = !entering && !area.hasAttribute('data-poll-resync');
    area.querySelector('.poll-layout').classList.toggle('live-updates', animate);
    const responses = total + (total === 1 ? ' response' : ' responses');
    if ($('#coldTotal').textContent !== responses) $('#coldTotal').textContent = responses;
    drawColdCounts(entries, counts, round, animate);
    delete area.dataset.pollResync;
    updatePollTime(cold);
  }
}
function render() {
  if (awaitingIntro || (S.view?.coldOpen && S.view.coldOpen.stage !== 'join')) return renderCold(S.view?.coldOpen);
  leaveScene();
  document.body.classList.remove('cold-active');
  $('#presentNav').hidden = true;
  if ($('#start').classList.contains('after-story')) $('#start').hidden = true;
  delete $('#screen').dataset.cold;
  setScene();
  $('#screen').innerHTML = '';
  const sc = screens[S.step];
  S.mountDone = mountDone;
  if (sc && sc.mount) safe(() => sc.mount(), null);
  if (S.step === 4 && !S.revealHold) cardAt = Date.now();
  S.revealFollow = false;
  if (mountDone) { mountDone = false; S.mountDone = false; finishTlQuiet(); }
  sweepImages($('#screen'));
  sound.music(STEP_MUSIC[S.step]);
  if (S.step !== 3) sound.intensity(0);
  revealSweep();
  lastSec = null;
  buzzed = false;
  hints();
  corners();
  pauseBox();
}
function goStep(n, o = {}) {
  n = clamp(n, 0, LAST_STEP);
  const changed = n !== S.step;
  // the presenter ended a live window: wait for the server's final deal list before drawing card 1
  if (changed && n === 4 && S.step === 3 && !o.fromServer && demo === null && S.view && S.view.phase === 'deal') { S.revealHold = Date.now(); presenterEndAt = Date.now(); }
  else if (n !== 4) S.revealHold = 0;
  if (n < 4) wantRevealed.clear();
  if (changed) {
    stepAt = Date.now();
    localStepSince = o.fromServer ? 0 : nowMs();
  }
  if (changed && !o.fromServer) navStepAt = Date.now();
  if (changed && n === 3) allDealtSaid = false;
  if (changed && joinOpen) setJoin(false);
  // back to a screen the room has seen: no replayed build to eat the next →
  if (changed && n < S.step && !o.fromServer) mountDone = true;
  if (changed) screens[S.step]?.leave?.();
  S.step = n;
  if (n === 4) {
    const total = revealOrder().length;
    if (o.revealIdx != null) S.revealIdx = o.revealIdx;
    else if (o.fromServer) {
      const r = ((S.view && S.view.revealed) || []).length;
      S.revealIdx = resumeRevealIdx(r, total);
    } else S.revealIdx = 0;
  }
  if (changed && !o.fromServer) {
    pendingStep = n;
    pendingAt = Date.now();
    if (demo === null) sendStep(n, o.rehearsalFill);
    sound.sfx('whoosh');
  }
  render();
  if (changed) wipeIn();
  if (demo !== null) {
    const u = new URL(location.href);
    u.searchParams.set('demo', String(n));
    try { history.replaceState(history.state, '', u.toString()); } catch (e) { /* ignore */ }
  }
}
function wipeIn() {
  const g = gsap();
  const wipe = $('#wipe');
  if (g && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    g.fromTo(wipe, { x: -1500, opacity: 1 }, { x: 1500, duration: 0.6, ease: 'power3.inOut', onComplete: () => g.set(wipe, { opacity: 0 }) });
  }
}
// Tell the server the new step. A send that fails on the way is tried again (1, 2, 3... s apart, about a minute in
// all) while the projector stays on that step; the banner says "Syncing" meanwhile.
function sendStep(n, rehearsalFill) {
  const sync = stepSync = { n, tries: 0, at: Date.now() };
  const conn = S.conn;
  const msg = { op: 'step', step: n, ...(rehearsalFill ? { rehearsalFill: true } : {}) };
  const attempt = async () => {
    if (stepSync !== sync || S.step !== n || !conn || conn !== S.conn) return;
    const r = await (stepSync.tries ? S.conn.admin(msg).catch(() => null) : admin(msg));
    if (stepSync !== sync || conn !== S.conn) return;
    if (!transportFailed(r) || (S.view && S.view.step === n)) { stepSync = null; banner(); return; }
    stepSync.tries++;
    pendingStep = n;
    pendingAt = Date.now();
    banner();
    if (stepSync.tries > 12) { stepSync = null; banner(); toast('Could not reach the game. Check the Wi-Fi.', 3000); return; }
    setTimeout(attempt, Math.min(5000, 1000 * stepSync.tries));
  };
  attempt();
}
// "Press again": only a deliberate second press confirms (confirmPress in logic.js). A double tap or a bouncing
// clicker lands too soon: it is ignored, the prompt stays armed (from that press) and its toast stays up.
function confirmTwice(what, msg) {
  const now = Date.now();
  const c = confirmPress(what, confirmWhat, confirmAt, now);
  if (c === 'confirm') { confirmWhat = ''; toastOff(); return true; }   // the prompt is answered: take it down
  if (c === 'wait') flashHint();
  confirmWhat = what;
  confirmAt = now;
  toast(msg, CONFIRM_MS);
  hints();
  return false;
}
// the "end the window" prompt is up: the next press ends it (the hint says so until the prompt runs out)
function endArmed() { return S.step === 3 && confirmWhat === 'endwin' && Date.now() - confirmAt < CONFIRM_MS; }
// Before the room is live on this page a step would never reach the server (and Join would come back): wait.
function notLive() {
  if (canNavigate(demo !== null, S.conn, S.view)) return false;
  toast('Connecting...');
  return true;
}
function next() {
  if (bonusOpen() || !S.started || notLive()) return;
  if (S.step === 4 && S.revealHold) return;            // still waiting for the final deal list
  // a nervous double tap: the press that changed the step (or put the card up) counts, a second one this soon does not
  if (pressTooSoon(Date.now(), navStepAt, cardAt, S.step)) { flashHint(); return; }
  navAt = Date.now();
  // a second press that confirms "end the window" must not be eaten by a running animation
  const armed = endArmed();
  // a reflex double press: the first one skipped the animation, a second within 0.6 s must not skip a whole deal
  if (!armed && Date.now() - skipAt < 600) return;
  if (drillIntro()) {
    if (demo !== null) {
      demoDrillStage('open');
    } else if (S.view?.phase === 'drill' && !revealingDrill) {
      revealingDrill = true;
      admin({ op: 'drillOpen' }).finally(() => { revealingDrill = false; });
    }
    skipAt = Date.now();
    return;
  }
  // a build that is nearly done (not the reveal, whose stamp tells the phones) lets → move on at once
  const nearlyDone = S.step !== 4 && tlBusy() && tlProgress() >= buildPass();
  if (!armed && !nearlyDone && finishTl()) { skipAt = Date.now(); hints(); flashHint(); return; }
  // a screen with a second beat (the mirror's answer chips) shows it before moving on
  const sc = screens[S.step];
  if (sc && sc.beat && safe(() => sc.beat(), false)) { skipAt = Date.now(); followMark(); hints(); return; }
  if (S.step === 7 && !S.view?.drill?.revealed) {
    if (demo !== null) {
      demoDrillStage('released');
      return;
    }
    if (!revealingDrill) {
      revealingDrill = true;
      admin({ op: 'drillReveal' }).then(() => { revealingDrill = false; });
    }
    return;
  }
  const n = revealOrder().length;
  if (S.step === 3) {
    const live = S.view && S.view.phase === 'deal';
    // every group already has its deal (and the window is past its first two minutes): one press reveals
    if (live && timeLeftMs() > 5000 && !earlyReveal()) {
      if (!confirmTwice('endwin', 'Window still open. Press → again to end it.')) return;
    }
    return goStep(4);
  }
  if (S.step === 4 && S.revealIdx < n) { S.revealIdx++; render(); return; }
  if (S.step < LAST_STEP) goStep(S.step < 2 ? S.step + 2 : S.step + 1, { rehearsalFill: fillOnNext && canFillRehearsal() });
  else toast('This is the last screen.');
}
function back() {
  if (bonusOpen() || !S.started || notLive()) return;
  navAt = Date.now();
  if (screens[S.step]?.previousBeat?.()) {
    skipAt = 0;
    hints();
    return;
  }
  // stepping back from a live window cancels every vote and offer and restarts the clock: ask first
  if (S.step === 3 && S.view && S.view.phase === 'deal') {
    if (!confirmTwice('leavewin', 'Press ← again to stop the deal window.')) return;
  }
  // the drill moves every phone: ask first, like the deal window
  if (S.step === 7 && !confirmTwice('leavedrill', 'Press ← again to leave the drill. Phones go back too.')) return;
  if (S.step === 4 && S.revealIdx > 0) { S.revealIdx--; mountDone = true; render(); return; }
  if (S.step === 4) {
    if (!confirmTwice('reopen', 'Press ← again to reopen the deal window (restarts ' + fmtTime(CONFIG.dealSeconds * 1000) + ').')) return;
    return goStep(3);
  }
  if (S.step === 5) return goStep(4, { revealIdx: revealOrder().length });
  if (S.step > 0) goStep(S.step <= 2 ? 0 : S.step - 1);
}
S.actions.next = next;
S.actions.back = back;
S.actions.goStep = goStep;

/* ---------------- views from the server ---------------- */
function dispatchEvent(ev) {
  const sc = screens[S.step];
  if (ev.type === 'clock' && ev.delta) toast((ev.delta > 0 ? '+' : '−') + Math.abs(ev.delta) + ' s');
  else if (ev.type === 'clock' && ev.paused != null) toast(ev.paused ? 'Paused' : 'Running');
  else if (ev.type === 'bots') toast(ev.on ? 'Practice ON: bots joining' : 'Practice off');
  else if (ev.type === 'dealCancelled') toast('Deal undone');
  if (sc && sc.onEvent) safe(() => sc.onEvent(ev), null);
}
function applyView(view) {
  if (!view || typeof view !== 'object' || !S.started) return;
  const prev = S.view;
  if (prev && (view.gen < prev.gen || (view.gen === prev.gen && view.seq < prev.seq))) return;
  if (view.ended && S.room) { closeFinishedRoom(); return; }
  if (typeof view.now === 'number') S.skew = view.now - Date.now();
  // the window ran out on the server: buzz once (the 250 ms countdown rarely sees 0:00 before this view lands)
  if (demo === null && buzzOnEnd(prev, view, Date.now(), presenterEndAt, lastBuzzAt, cutAt)) buzz();
  const prevOrder = S.step === 4 && prev ? revealOrder(prev).map((d) => d.id).join(',') : null;
  const firstOfGen = !prev || view.gen !== lastGen;
  S.prev = prev;
  S.view = view;
  const wasCold = awaitingIntro || document.body.classList.contains('cold-active');
  awaitingIntro = false;
  const beforeMount = sceneVisit;
  const evs = view.events || [];
  let fresh = [];
  if (firstOfGen) {
    lastEv = evs.reduce((last, ev) => Math.max(last, ev.id), 0);
    lastGen = view.gen;
    revealSent.clear();
  } else {
    fresh = evs.filter(e => e.id > lastEv).sort((a, b) => a.id - b.id);
    if (fresh.length) lastEv = fresh[fresh.length - 1].id;
  }
  if (prev && firstOfGen) {
    localStepSince = 0;
    pendingStep = stepSync = null;
    wantRevealed.clear();
    S.revealHold = S.revealIdx = 0;
    delete $('#screen').dataset.cold;
    leaveBonus();
    if (joinOpen) setJoin(false);
    if (manualOpen) toggleManual();
  }
  if (view.coldOpen && view.coldOpen.stage !== 'join') return renderCold(view.coldOpen);
  // A snapshot can span several phase changes, even a round trip back to the
  // same step. Only events following its final phase marker belong here.
  const boundary = fresh.findLastIndex(ev => ev.type === 'phase');
  if (boundary >= 0) {
    const phase = fresh[boundary];
    if (phase.step === S.step && phase.ts >= localStepSince) localStepSince = 0;
    fresh = fresh.slice(boundary + 1);
  }
  // An event can first arrive after a local out-and-back, before the server confirms it.
  if (localStepSince) fresh = fresh.filter(ev => !Number.isFinite(ev.ts) || ev.ts >= localStepSince);
  // follow the server's step (the other presenter, the window ending, a refresh)
  // (a step write still on its way keeps this page on its own step: a slow POST must not snap it back and cancel it)
  if (pendingStep !== null && !keepPending(pendingStep, pendingAt, Date.now(), view.step, stepSync ? stepSync.n : null)) pendingStep = null;
  if (typeof view.step === 'number' && view.step !== S.step && pendingStep === null) {
    goStep(view.step, { fromServer: true });
  } else if (wasCold || (prev && firstOfGen) ||
      (boundary >= 0 && prev?.phase === view.phase && S.step === view.step)) {
    render();
  } else if (S.step === 4 && S.revealHold && view.phase === 'reveal') {
    // the server closed the window: its deal list is final now
    S.revealHold = 0;
    S.revealIdx = 0;
    render();
  } else if (S.step === 4 && !S.revealHold && prevOrder !== null) {
    // the deal list changed under the reveal (the manual panel): keep the card on screen by its id
    // (an empty old list was never a ranking: the new list starts at card 1)
    const order = revealOrder(view);
    const ids = order.map((d) => d.id).join(',');
    if (ids !== prevOrder) {
      if ($('.s4r') && (rankingRows(view).length || rankingRows(prev).length)) {
        S.revealIdx = order.length; // refresh the ranking in place, even if it had only no-deal groups
      } else {
        const k = keepCardIdx(prevOrder ? prevOrder.split(',') : [], order.map((d) => d.id), S.revealIdx);
        S.revealIdx = k.idx;
        if (k.render) render(); else hints();
      }
    }
  }
  if (S.step !== view.step || STEP_PHASE[S.step] !== view.phase) fresh = [];
  // a second presenter page: follow the driving page's reveal cards, ranking and second beats (forward only)
  const sig = followSignal(fresh, S.step, revealOrder().map((d) => d.id), S.revealIdx, Date.now() - stepAt, Date.now() - navAt);
  if (sig && sig.idx != null && S.step === 4 && !S.revealHold) {
    S.revealIdx = sig.idx;
    S.revealFollow = true;
    render();
  } else if (sig && sig.beat) {
    const bs = screens[S.step];
    if (bs && bs.beat && safe(() => bs.beat(true), false)) hints();
  }
  const sc = screens[S.step];
  if (sceneVisit === beforeMount) {
    if (sc?.needsMount?.()) render();
    else if (sc?.update) safe(() => sc.update(), null);
  }
  fresh.forEach((ev, i) => sceneLater(() => dispatchEvent(ev), Math.min(i, 8) * 260));
  // "Practice with bots" at START: bots only in a room with no real phones (a resumed class keeps the D confirm)
  const ab = autoBots(view, wantBots);
  if (ab === 'send') { wantBots = false; admin({ op: 'bots', on: true, groups: 5 }); }
  else if (ab === 'refuse') { wantBots = false; toast(S.step === 0 ? 'Real players are in this game. Press D twice to add bots.' : 'Real players are in this game. Bots only on the Join screen.', 4000); }
  else if (view.bots && view.bots.on) wantBots = false;
  // every group has a deal: say once that → reveals now
  if (S.step === 3 && demo === null && !allDealtSaid && earlyReveal(view)) { allDealtSaid = true; toast('Every group has a deal. Press → to reveal.', 4000); }
  if (stepSync && view.step === stepSync.n) stepSync = null;
  revealSweep();
  touchSaved();
  hints();
  corners();
  pauseBox();
  banner();
}

/* ---------------- ticking clock, intensity, pause ---------------- */
function pauseBox() {
  const t = S.view && S.view.timer;
  const on = !!(S.started && S.step === 3 && t && t.paused && S.view.phase === 'deal');
  $('#pausebox').hidden = !on;
}
function updatePollTime(cold) {
  const el = $('#coldTime');
  if (!el || !cold?.voteEndsAt) return;
  const seconds = Math.max(0, Math.ceil((cold.voteEndsAt - nowMs()) / 1000));
  const time = Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  if (el.textContent !== time) el.textContent = time;
}
const coldNext = {vote1:'results1',results1:'evidence',evidence:'vote2',vote2:'results2',results2:'comparison',comparison:'hold',hold:'join'};
function navigateCold(forward) {
  if (ending || startBusy || openingPending || manualOpen || joinOpen) return;
  if (openingOptions) {
    if (forward && slideIndex === storySlides.length) openFirstVote();
    else openingSlide(slideIndex + (forward ? 1 : -1));
  } else if (S.view?.coldOpen) {
    const stage = coldNext[S.view.coldOpen.stage];
    if (stage && forward) admin({op:'coldOpenStage',stage});
  }
}
function adjustColdTime(seconds) {
  const stage = S.view?.coldOpen?.stage;
  if (stage === 'vote1' || stage === 'vote2') admin({op:'coldVoteTime', round:stage === 'vote1' ? 1 : 2, seconds});
}
function coldControls() {
  const stage = S.started && S.view?.coldOpen?.stage;
  const voting = stage === 'vote1' || stage === 'vote2';
  $('#presentNav').hidden = (!openingOptions && !coldNext[stage]) || joinOpen || manualOpen;
  if ($('#presentNav').hidden) return;
  $('#coldBackCue').hidden = !openingOptions || slideIndex === 0;
  const label = voting ? 'Close voting' : stage === 'hold' ? 'Join game' : 'Next';
  if ($('#coldNextLabel').textContent !== label) $('#coldNextLabel').textContent = label;
  $('#moreVote').hidden = $('#lessVote').hidden = !voting;
  $('#pourBtn').hidden = !openingOptions || !$('#storyArt video[data-blocked]');
}
function mainTick() {
  coldControls();
  if (document.body.classList.contains('cold-active')) updatePollTime(S.view?.coldOpen);
  if (!S.started || document.body.classList.contains('cold-active')) return;
  S.connectingFor = S.status === 'up' ? 0 : (S.connectingFor || 0) + 250;
  const sc = screens[S.step];
  if (sc && sc.tick) sc.tick();
  if (S.step === 3 && S.view) {
    const live = S.view.phase === 'deal' && !(S.view.timer && S.view.timer.paused) && !S.view.timer.__stopped;
    const ms = timeLeftMs();
    const sec = Math.ceil(ms / 1000);
    if (live && S.view.timer.endsAt) {
      if (sec !== lastSec) {
        if (sec <= 30 && sec > 0) sound.sfx('tick');
        sound.intensity(sec <= 30 ? (30 - sec) / 30 : 0);
        if (sec <= 0 && !buzzed && Date.now() - presenterEndAt > 4000 && Date.now() - lastBuzzAt > 4000) { buzzed = true; buzz(); }
        lastSec = sec;
      }
      if (sec > 0) buzzed = false;
    } else if (lastSec !== null && !live) { sound.intensity(0); lastSec = null; }
  }
  // the reveal waits for the server's final list (applyView ends the hold); a slow server only adds a line
  if (S.step === 4 && S.revealHold) { const w = $('.s4hold .hwait'); if (w) w.hidden = !holdSlow(S.revealHold, Date.now()); }
  if (S.step === 4 && ++sweepTick % 8 === 0) revealSweep();
  if (hintHtml() !== lastHint) hints();
  banner();
}
function buzz() { lastBuzzAt = Date.now(); sound.sfx('buzzer'); }

/* ---------------- start screen and connection ---------------- */
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
function startupPending() { return startBusy || goPending || openingPending; }
function hasLiveRoom() { return demo === null && S.started && S.room && S.conn; }
function askEndGame() {
  if (ending || $('#endDialog').open) return;
  const dialog = $('#endDialog');
  const description = $('#endDescription');
  if (hasLiveRoom()) description.textContent = 'Student phones will show Game ended. Your next game opens with a fresh room code.';
  else if (startupPending()) description.textContent = 'Exit after startup finishes. If this presentation opens a room, student phones will show Game ended.';
  else description.textContent = 'Close this presentation? Your saved game will still be available.';
  dialog.returnValue = '';
  dialog.showModal();
}
function endGame() {
  if (ending) return;
  ending = 'waiting';
  corners();
  finishExit();
}
async function finishExit() {
  if (ending !== 'waiting' || startupPending()) return;
  ending = 'closing';
  if (!hasLiveRoom()) { exitTab(); return; }
  const result = await admin({ op: 'end' });
  if (!S.room) { exitTab(); return; }   // the room's ended view can arrive before the acknowledgement
  if (result?.ok) closeFinishedRoom();
  else {
    ending = null;
    corners();
    toast('Room closure was not confirmed. Keep this presenter open and retry.', 6000);
  }
}
function closeFinishedRoom() {
  if (!S.room) return;
  const room = S.room;
  // Forget only pointers to this completed room. Practice can have a separate class room saved.
  for (const key of [ROOM_KEY, CLASS_KEY, BACKUP_KEY, OLD_ROOM_KEY]) {
    const saved = safe(() => JSON.parse(lsGet(key) || 'null'), null);
    if (saved?.room === room && saved.key) lsDel(key);
  }
  S.conn?.close();
  S.conn = null;
  S.room = null;
  S.key = null;
  S.started = false;
  sound.music(null);
  exitTab();
}
function exitTab() {
  if (ending === 'exited') return;
  ending = 'exited';
  leaveScene();
  stopPour();
  connectionOwner = null;
  const localShell = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  if (localShell || shortcutLaunch || window.opener || matchMedia('(display-mode: standalone)').matches) window.close();
  // Browser tabs can outlive window.close(). Put them on a clean Start screen.
  location.replace(location.pathname);
}
function savedRoom() {
  const s = safe(() => JSON.parse(lsGet(ROOM_KEY) || 'null'), null);
  return s && s.room && s.key ? s : null;
}
function migrateSaved() {
  if (savedRoom()) return;
  const old = safe(() => JSON.parse(lsGet(OLD_ROOM_KEY) || 'null'), null);
  if (old && old.room && old.key) lsSet(ROOM_KEY, JSON.stringify({ room: old.room, key: old.key, at: Date.now() }));
}
// remember when this room was last used (at most once a minute), and whether it has bots and which step it is on
function touchSaved() {
  if (demo !== null || !S.room) return;
  const r = savedRoom();
  if (!r || r.room !== S.room) return;
  const bots = botsOn();
  const rehearsal = !!S.view?.bots?.rehearsal;
  const step = S.view && typeof S.view.step === 'number' ? S.view.step : S.step;
  const real = S.view ? realPlayers(S.view) : undefined;
  if (Date.now() - savedTouchAt < 60000 && r.bots === bots && r.step === step
    && !!r.practice === !!(r.practice || (bots && !rehearsal)) && !!r.rehearsal === rehearsal
    && (real === undefined || r.real === real)) return;
  savedTouchAt = Date.now();
  lsSet(ROOM_KEY, JSON.stringify(savedAfter(r, bots, step, savedTouchAt, real, rehearsal)));
}
// What the server knows about a saved room: { exists:false }, the info, or null when we cannot tell (offline, a
// Wi-Fi sign-in page). One quick retry before giving up.
// Each try has a 5 s deadline for the headers and the body (a stalled request must not lock START); a try that ran
// out of time is not repeated, so the question shows within about 5 s.
const INFO_MS = 5000;
async function roomInfo(code) {
  for (let i = 0; i < 2; i++) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(() => { try { if (ac) ac.abort(); } catch (e) { /* ignore */ } }, INFO_MS);
    try {
      const b = await deadline((async () => {
        const res = await fetch('/api/room/' + encodeURIComponent(code) + '/info', { cache: 'no-store', signal: ac ? ac.signal : undefined });
        // only the room service's own "No such room." means gone; any other 404 (a proxy, a Wi-Fi page) is "cannot tell"
        if (res.status === 404) { const body = await res.json().catch(() => null); return roomGoneReply(404, body) ? { exists: false } : null; }
        return res.json();
      })(), INFO_MS + 200);
      if (b && (b.ok || b.exists === false)) return b;
    } catch (e) {
      if (e && (e.reason === 'timeout' || e.name === 'AbortError')) return null;
    } finally { clearTimeout(t); }
    if (!i) await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}
function setStatus(s) {
  S.status = s;
  if (s === 'up') upOnce = true;
  else if ($('#coldTotal')) $('#screen').dataset.pollResync = 'true';
  banner();
}
const CREATE_MS = 8000;
// The game's client code. A failed load is tried once more after 1.5 s; after that START comes back (Enter tries
// again). A retry asks with a fresh address: a browser may remember a failed module load.
let clientTries = 0;
const loadClient = () => import(clientTries++ ? '../shared/client.js?try=' + clientTries : '../shared/client.js');
async function connectLive({ fresh = false, bots = false, intro } = {}) {
  wantBots = bots;
  try {
    if (!S.client) {
      try { S.client = await loadClient(); } catch (e) { await sleep(1500); S.client = await loadClient(); }
    }
    S.clientFailed = false;
  } catch (e) {
    console.warn('client load failed', e);
    S.client = null;
    S.clientFailed = true;
    showStart(true);
    const message = 'Cannot reach the game server. Check the Wi-Fi, then press START.';
    $('#resumeInfo').textContent = message;
    toast(message, 6000);
    return;
  }
  if (ending) return;   // the client loaded, but this start has not yet taken ownership of a room
  try {
    let r = fresh ? null : savedRoom();
    if (fresh) stopOldBots(savedRoom());
    if (!r) {
      // a stalled POST /api/room would leave "Connecting..." up forever: give up after 8 s (catch below: toast, START)
      const made = await deadline(S.client.createRoom(intro ? { intro } : undefined), CREATE_MS);
      r = { room: made.room, key: made.key, at: Date.now() };
      // A confirmed exit can close this room with its in-memory key without replacing another saved game.
      const dialog = $('#endDialog');
      if (dialog.open) await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
      if (!ending) {
        lsSet(ROOM_KEY, JSON.stringify(r));
        lsDel(BACKUP_KEY);   // an older room that looked gone is no longer offered after a new game starts
      }
    }
    S.room = r.room;
    S.key = r.key;
    corners();
    if (!awaitingIntro && S.step === 0 && screens[0].update) screens[0].update();
    goneChecks = 0;
    connectTo(r);
  } catch (e) {
    console.warn('connect failed', e);
    // the server's own words (e.g. "Too many new games. Try again in a while."), long enough to read
    showStart(true);
    const message = startFailText(e);
    $('#resumeInfo').textContent = message;
    toast(message, 6000);
  }
}
let connectionOwner = null;
function connectTo(r) {
  const owner = connectionOwner = {};
  const current = () => owner === connectionOwner && S.started && S.room === r.room;
  S.conn = S.client.connect({
    room: r.room, dev: S.client.getDeviceId() + '-pres', key: r.key,
    onState: (view) => { if (current()) { goneChecks = 0; applyView(view); } },
    onStatus: (status) => { if (current()) setStatus(status); },
    onGone: () => { if (current()) roomGone(r.room); },
  });
}
// New game: switch the old room's practice bots off first, so they stop waking that room. Fire and forget: if it
// fails, the old room's bots still fall asleep after 10 minutes with no human message.
function stopOldBots(old) {
  if (!old || !old.room || !old.key || !S.client) return;
  try {
    const body = JSON.stringify({ dev: S.client.getDeviceId() + '-pres', key: old.key, msg: { t: 'admin', op: 'bots', on: false } });
    fetch('/api/room/' + encodeURIComponent(old.room) + '/msg', { method: 'POST', headers: { 'content-type': 'text/plain' }, body, keepalive: true })
      .catch(() => { /* best effort */ });
  } catch (e) { /* best effort */ }
}
// The connection says the room is gone. A stray 404 (a proxy or Wi-Fi page on a poll) must not throw away the only
// copy of the presenter key, so ask the room first: only its own "No such room." ends the game here. Anything else
// reconnects to the same room. Even then the key is only moved aside (BACKUP_KEY): START brings it back if the room
// answers again (a room that failed to load for a moment).
let goneChecks = 0;
async function roomGone(code) {
  if (S.room !== code) return;
  const conn = S.conn;
  const info = await roomInfo(code);
  if (S.room !== code || S.conn !== conn) return;
  if (!(info && info.exists === false) && goneChecks < 6) {
    goneChecks++;
    connectionOwner = null;
    try { if (conn) conn.close(); } catch (e) { /* ignore */ }
    setTimeout(() => {
      if (S.room !== code || S.conn !== conn) return;
      const r = savedRoom();
      if (r && r.room === code) connectTo(r);
    }, Math.min(8000, 1000 * goneChecks));
    return;
  }
  goneChecks = 0;
  try { if (conn) conn.close(); } catch (e) { /* ignore */ }
  S.conn = null;
  S.view = null;
  S.room = null;
  const r = savedRoom();
  if (r && r.room === code) backupSaved(r);
  showStart(true);
  $('#resumeInfo').textContent = 'Game ' + code + ' expired. START makes a new one.';
  toast('That game expired. Press START for a new one.', 4000);
}
function backupSaved(r) {
  lsSet(BACKUP_KEY, JSON.stringify({ ...r, goneAt: Date.now() }));
  lsDel(ROOM_KEY);
}
function backupRoom() { return safe(() => JSON.parse(lsGet(BACKUP_KEY) || 'null'), null); }

/* ---------------- resume or new game (start screen) ---------------- */
function hideChoice() {
  choosing = null;
  $('#st-choice').hidden = true;
  $('#start').classList.remove('choosing');
}
// The focused button is the gold one, and the line under the buttons says what Enter does.
function choiceFocus(which) {
  if (!choosing) return;
  choosing.focus = which;
  const b = $(which === 'new' ? '#ch-new' : '#ch-resume');
  const other = $(which === 'new' ? '#ch-resume' : '#ch-new');
  b.classList.add('primary');
  other.classList.remove('primary');
  try { b.focus({ preventScroll: true }); } catch (e) { b.focus(); }
  const name = which === 'new' ? 'New game' : (choosing.practice ? 'Resume practice' : 'Resume');
  $('#ch-keys').innerHTML = `<kbd>Enter</kbd> ${esc(name)} <span class="sep">·</span> <kbd>←</kbd><kbd>→</kbd> switch <span class="sep">·</span> <kbd>Esc</kbd> back`;
}
function showChoice(r, info, o, why) {
  // a class-sized room is never called practice, even with bots on (a class that pressed D)
  const pl = practiceLabel(info, r);
  const practiceNow = pl === 'now';
  const practice = !!pl;
  const def = why === 'new' ? 'new' : choiceDefault(info, r, Date.now());
  choosing = { r, info, o, practice, at: Date.now() };
  const step = info && Number.isInteger(info.step) ? info.step : (!info && Number.isInteger(r.step) ? r.step : null);
  const at = step != null ? STEP_NAMES[step] + (step >= LAST_STEP ? ' (finished)' : '') : null;
  const bits = [];
  if (at) bits.push('It is at: ' + at);
  if (info && info.deals) bits.push(info.deals + (info.deals === 1 ? ' deal' : ' deals'));
  if (practiceNow) bits.push('practice bots on');
  else if (practice) bits.push('a practice game');
  if (info && info.players) bits.push(info.players + (info.players === 1 ? ' player' : ' players'));
  const old = !r.at || Date.now() - r.at > STALE_MS;
  if (old) bits.push('from ' + (r.at ? Math.round((Date.now() - r.at) / 3600000) + ' h ago' : 'before'));
  let sub = bits.join(' · ') || 'Resume it or start fresh.';
  if (why === 'saved' && !info) sub = 'Could not check it (Wi-Fi?). ' + sub;
  $('#ch-title').textContent = why === 'new' ? 'Start a new game?' : 'Game ' + r.room + ' is saved';
  $('#ch-sub').textContent = why === 'new' ? 'Phones in ' + r.room + ' must scan the new QR.' : sub;
  $('#ch-resume').textContent = 'Resume ' + r.room + (practice ? ' (PRACTICE)' : step != null ? ' (at ' + STEP_NAMES[step] + ')' : '');
  $('#ch-new').textContent = 'New game';
  $('#st-choice').hidden = false;
  $('#start').classList.add('choosing');
  choiceFocus(def);
  const g = gsap();
  if (g) g.fromTo('#st-choice', { opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(1.6)' });
  setTimeout(() => { if (choosing) choiceFocus(choosing.focus); }, 60);
}
// START: resume the saved room only when that is surely right. A dead room makes a new one by itself; a room that
// is past the join step, has bots on, has deals, is more than 2 h old, or cannot be checked asks first.
async function pressStart(o = {}) {
  if (ending || startupPending() || S.started || choosing) return;
  // START is the same window after F5: it brings back the room this window was showing. A class room the Practice
  // shortcut set aside comes back only through the class shortcut (goStart), never here: F5 then Enter in a practice
  // window must not swap the running practice game for the class lobby.
  let r = savedRoom();
  if (!r && !o.fresh && backupUsable(backupRoom(), Date.now())) {
    // a room that looked gone earlier (this page moved its key aside): if it answers now, it is the saved game again
    const bk = backupRoom();
    startBusy = true;
    $('#resumeInfo').textContent = 'Checking game ' + bk.room + '...';
    let bi = null;
    try { bi = await roomInfo(bk.room); } finally { startBusy = false; finishExit(); }
    if (ending) return;
    if (bi && bi.ok && !bi.ended) {
      const { goneAt, ...keep } = bk;
      void goneAt;
      lsSet(ROOM_KEY, JSON.stringify(keep));
      lsDel(BACKUP_KEY);
      r = savedRoom();
      if (r) return showChoice(r, bi, o, 'saved');
    }
    $('#resumeInfo').textContent = '';
  }
  if (o.fresh || !r) return classStart(o);
  startBusy = true;
  let info = null;
  $('#resumeInfo').textContent = 'Checking game ' + r.room + '...';
  try { info = await roomInfo(r.room); } finally { startBusy = false; $('#resumeInfo').textContent = 'Game ' + r.room + ' is saved.'; finishExit(); }
  if (ending) return;
  if (info?.ended) return classStart({ ...o, fresh: true });
  if (info && info.exists === false) {
    backupSaved(r);
    toast('Game ' + r.room + ' expired. Making a new one.', 2600);
    return classStart({ ...o, fresh: true });
  }
  if (startChoice(info, r, Date.now(), o) === 'ask') return showChoice(r, info, o, 'saved');
  return classStart(o);
}

let startBusy = false;
let openingOptions = null;
let intro = 'beverage';
let awaitingIntro = false;
const debrief = 'What changed after the offer? Hear one reason to switch and one reason to stay. If Ridgeline wants ownership, buying the smaller brand is clearer than merging. If the pilot matters most, what commitment does distribution avoid?';
const storySlides = [
  ['Ridgeline Beverage Distribution', 'You run Ridgeline, a regional distributor much larger than Fizz. You get drinks from makers into stores.', 'ridgeline'],
  ['Fizz', 'Fizz started selling bright citrus-ginger soda at weekend markets. Its local following grew. Now the founders need more stores and want a say in pricing and growth.', 'fizz'],
  ['Market Row', 'This grocery chain has a prominent endcap: a display at the aisle end that shoppers pass. More shoppers will see Fizz there. Ridgeline handles stocking and delivery.', 'market-row']
];
let slideIndex = 0;
function stopPour() {
  const clip = $('#storyArt video');
  if (!clip) return;
  clip.onerror = null;
  clip.pause();
  clip.removeAttribute('src');
  clip.load();
}
function playPour(clip) {
  clip.play().then(() => { delete clip.dataset.blocked; }, () => {
    if (clip.isConnected) clip.dataset.blocked = 'true';
  }).finally(coldControls);
}
function openingSlide(index) {
  slideIndex = Math.max(0, Math.min(storySlides.length, index));
  const second = slideIndex === storySlides.length;
  const slide = storySlides[slideIndex];
  $('#opening').dataset.slide = second ? 'choices' : slide[2];
  const art = $('#storyArt');
  stopPour();
  art.replaceChildren();
  if (slide) {
    const files = slideIndex === 0 ? ['endcap-deal','ridgeline'] : [slide[2]];
    for (const file of files) {
      const image = new Image();
      image.alt = file === 'endcap-deal' ? 'The Endcap Deal' : slide[0];
      image.src = './'+file+'.png';
      art.append(image);
    }
    if (slideIndex === 1) {
      const clip = document.createElement('video');
      clip.muted = clip.playsInline = true;
      clip.setAttribute('aria-label', 'Fizz soda being poured');
      clip.poster = './fizz-pour.webp';
      clip.onerror = () => {
        const poster = new Image();
        poster.alt = 'Fizz citrus-ginger soda';
        poster.onload = () => clip.replaceWith(poster);
        poster.onerror = () => {
          const label = document.createElement('strong');
          label.className = 'fizz-fallback';
          label.textContent = 'Citrus + ginger';
          clip.replaceWith(label);
        };
        poster.src = clip.poster;
      };
      clip.src = './fizz-pour.mp4';
      art.append(clip);
      playPour(clip);
    }
    if (slideIndex === 2) {
      const store = new Image();
      store.alt = 'Market Row storefront and grocery aisles';
      store.onerror = () => store.remove();
      art.append(store);
      store.src = './market-row-store.webp';
    }
  }
  $('#dealOptions').hidden = !second;
  $('#dealOptions').innerHTML = '<span><b>Buy Fizz</b>Own the brand. Pay upfront and take on its risk.</span><span><b>Merge</b>Combine teams and agree on shared control.</span><span><b>Team up</b>Negotiate distribution terms. Each partner stays independent.</span>';
  $('#neighbor').hidden = !second;
  $('#neighbor').textContent = 'Which deal would you choose, and why?';
  $('#casePrompt').textContent = second ? 'How should Ridgeline bring Fizz to Market Row?' : slide[1];
  const title = $('#opening h1');
  title.textContent = second ? 'Make your opening call.' : slide[0];
  title.focus();
  coldControls();
}
function classStart(o = {}) {
  if (ending) return;
  if (o.bots || (!o.fresh && savedRoom())) return startGame(o);
  hideChoice();
  intro = 'beverage';
  $('#introv').pause();
  openingOptions = { ...o, previous: savedRoom()?.room };
  $('#start').classList.add('opening');
  $('#opening').hidden = false;
  openingSlide(0);
}
async function startGame(o = {}) {
  if (ending || S.started || startBusy) return;
  hideChoice();
  startBusy = true;
  try {
    awaitingIntro = !!o.intro || (!o.fresh && !!savedRoom());
    if (awaitingIntro) sound.music(null);
    loadAudio();
    sound.unlock();
    sound.replayMusic();
    $('#start').classList.add('go');
    S.started = true;
    stopPour();
    $('#introv').pause();
    $('#start').hidden = true;
    $('#start').classList.remove('opening');
    $('#opening').hidden = true;
    sound.sfx('whoosh');
    S.step = 0;
    render();
    if (!awaitingIntro) wipeIn();
    FX.preloadMotion();
    hints();
    corners();
    await connectLive(o);
  } finally { startBusy = false; finishExit(); }
}
function showStart(again) {
  connectionOwner = null;
  stepSync = pendingStep = null;
  localStepSince = 0;
  wantRevealed.clear();
  S.revealHold = S.revealIdx = 0;
  if (manualOpen) toggleManual();
  if (joinOpen) setJoin(false);
  leaveScene();
  $('#screen').replaceChildren();
  delete $('#screen').dataset.cold;
  document.documentElement.classList.remove('go1');
  const st = $('#start');
  awaitingIntro = false;
  document.body.classList.remove('cold-active');
  S.started = false;
  st.hidden = false;
  st.classList.remove('go','opening','after-story');
  $('#opening').hidden = true;
  openingOptions = null;
  const g = gsap();
  if (g) { g.killTweensOf(st); g.set(st, { opacity: 1, scale: 1 }); }
  if (again) startBusy = false;
  hideChoice();
  const r = savedRoom();
  $('#resumeInfo').textContent = r ? `Game ${r.room} is saved.` : '';
  $('#newGame').hidden = !r;
  hints();
  corners();
}
let openingPending = false;
function openFirstVote() {
  const o = openingOptions;
  if (ending || !o) return;
  openingOptions = null;
  openingPending = true;
  startLock(() => startGame({ intro, fresh: o.fresh && savedRoom()?.room === o.previous })).finally(() => { openingPending = false; finishExit(); });
}

function buildStart() {
  $('#st-mark').innerHTML = markArt();   // the fallback until the manifest arrives (startArt)
  const r = savedRoom();
  $('#resumeInfo').textContent = r ? `Game ${r.room} is saved.` : '';
  $('#newGame').hidden = !r;
  $('#startBtn').addEventListener('click', () => {
    if (ending) return;
    if (S.started && S.view?.coldOpen?.stage === 'hold') admin({op:'coldOpenStage',stage:'join'}); else pressStart();
  });
  $('#practiceStart').addEventListener('click', () => pressStart({ bots: true }));
  // one tap opens a short confirm (the same two big buttons), no hidden double-click
  $('#newGame').addEventListener('click', async () => {
    if (ending || startupPending() || S.started || choosing) return;
    // the room it names is the one START shows (this window's saved room)
    const s = savedRoom();
    if (!s) return classStart({ fresh: true });
    showChoice(s, null, {}, 'new');
  });
  $('#ch-resume').addEventListener('click', () => { const c = choosing; if (c) startGame({ ...c.o, fresh: false }); });
  $('#ch-new').addEventListener('click', () => { const c = choosing; classStart({ ...(c ? c.o : {}), fresh: true }); });
  $('#ch-resume').addEventListener('focus', () => { if (choosing && choosing.focus !== 'resume') choiceFocus('resume'); });
  $('#ch-new').addEventListener('focus', () => { if (choosing && choosing.focus !== 'new') choiceFocus('new'); });
  const g = gsap();
  if (g) {
    g.fromTo('#st-mark', { opacity: 0, scale: 0.7, y: 30 }, { opacity: 1, scale: 1, y: 0, duration: 1.1, ease: 'back.out(1.5)' });
    g.fromTo('.st-title span', { opacity: 0, y: 60, rotationX: -60 }, { opacity: 1, y: 0, rotationX: 0, duration: 0.8, stagger: 0.05, ease: 'power3.out', delay: 0.25 });
    g.fromTo('.st-sub', { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.7, delay: 0.9 });
    g.fromTo('#startBtn', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.8, delay: 1.1, ease: 'back.out(1.8)' });
    g.fromTo('.st-hint,.st-foot', { opacity: 0 }, { opacity: 1, duration: 0.8, delay: 1.7 });
  }
}
// The start screen's art, once the manifests are in: the title mark and the intro video.
function startArt() {
  $('#st-mark').innerHTML = markArt();
  const iv = motionUrl('motion.intro');
  const v = $('#introv');
  if (iv && v && !S.started && !openingOptions) {
    v.src = iv;
    v.hidden = false;
    v.addEventListener('error', () => { v.hidden = true; });
    v.addEventListener('ended', () => { v.style.opacity = 0.0; });
    const p = v.play();
    if (p && p.catch) p.catch(() => { v.hidden = true; });
  }
}

/* ---------------- manual panel ---------------- */
const ADM_KIND = ['buy', 'merge', 'contract', 'stake', 'jv'];
function renderManual() {
  const el = $('#manual');
  el.hidden = !manualOpen;
  if (!manualOpen) return;
  const v = S.view || { teams: [], deals: [], offers: [], companies: [] };
  const teamBy = {};
  v.teams.forEach((t) => { if (t.co) teamBy[t.co] = t; });
  const dealBy = {};
  v.deals.forEach((d) => { dealBy[d.a] = d; dealBy[d.b] = d; });
  const tiles = COMPANIES.map((c) => {
    const t = teamBy[c.id];
    const d = dealBy[c.id];
    const sub = d ? kindShort(d.kind) + ' with ' + nameOf(d.a === c.id ? d.b : d.a) : t ? 'Group ' + t.grp : 'Open';
    return `<button data-co="${c.id}" class="${manualSel.includes(c.id) ? 'sel' : ''} ${t ? 'taken' : ''}">${esc(c.name)}<small>${esc(sub)}</small></button>`;
  }).join('');
  // free companies: no group, no deal. A late group needs one; the Computer says no to offers when they run low.
  const free = COMPANIES.filter((c) => !teamBy[c.id] && !dealBy[c.id]).length;
  const held = !!(v.counts && v.counts.held);
  let body = `<div class="note free${free ? '' : ' none'}">Free companies: <b>${free}</b>${held ? ' (saved for late groups)' : ''}</div>`;
  if (manualMode === 'claim') {
    body += `<div class="note">Group</div><div class="grow">${Array.from({ length: 12 }, (_, i) => `<button data-g="${i + 1}" class="${manualGrp === i + 1 ? 'sel' : ''}">${i + 1}</button>`).join('')}</div>`;
    body += `<div class="note">Tap a company to give it to Group ${manualGrp}. Tap a hand-given one to free it.</div><div class="mt">${tiles}</div>`;
  } else if (manualMode === 'deal') {
    const [a, b] = manualSel;
    body += `<div class="note">${a && b ? `<b>${esc(nameOf(a))}</b> + <b>${esc(nameOf(b))}</b>: pick a type` : 'Tap two companies, then a type.'}</div>`;
    if (a && b) body += `<div class="row">${ADM_KIND.map((k) => `<button data-kind="${k}">${esc(kindLabel(k))}</button>`).join('')}</div>`;
    body += `<div class="mt">${tiles}</div>`;
  } else if (manualMode === 'players') {
    const away = v.teams.reduce((n, t) => n + (t.away || 0), 0);
    body += `<div class="note">Offline = phone gone over 25 s. They hold no role.</div>`;
    body += `<div class="row"><button data-purge="1" ${away ? '' : 'disabled'}>Remove offline players (${away})</button></div>`;
    body += v.teams.length ? v.teams.map((t) => {
      const sure = clearArm.g === t.grp && Date.now() - clearArm.at < 3000;
      return `<div class="dl"><span>Group ${t.grp}${t.name ? ' · ' + esc(t.name) : ''} · ${t.size} ${t.size === 1 ? 'phone' : 'phones'}${t.away ? ` (${t.away} offline)` : ''}</span><button data-clear="${t.grp}">${sure ? 'Click again to clear' : 'Clear group'}</button></div>`;
    }).join('') : '<div class="note">No groups yet.</div>';
  } else if (manualMode === 'undo') {
    body += v.deals.length ? v.deals.map((d) => `<div class="dl"><span>${esc(nameOf(d.a))} + ${esc(nameOf(d.b))} (${esc(kindShort(d.kind))})</span><button data-undo="${esc(d.id)}">Undo</button></div>`).join('') : '<div class="note">No deals yet.</div>';
  } else {
    body += v.offers.length ? v.offers.map((o) => `<div class="dl"><span>${esc(nameOf(o.from))} to ${esc(nameOf(o.to))} (${esc(kindShort(o.kind))})</span><button data-accept="${esc(o.id)}">Accept</button></div>`).join('') : '<div class="note">No offers waiting.</div>';
  }
  const html = `<h3>Manual panel <button data-close>Close (M)</button></h3>
    <div class="row tabs">${['claim', 'deal', 'undo', 'offers', 'players'].map((m) => `<button data-mode="${m}" class="${manualMode === m ? 'on' : ''}">${m.toUpperCase()}</button>`).join('')}</div>${body}`;
  if (el.dataset.content !== html) { el.dataset.content = html; el.innerHTML = html; }
}
const clearArm = { g: null, at: 0 };
function manualClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  b.blur();
  if (b.dataset.close !== undefined) return toggleManual();
  if (b.dataset.mode) { manualMode = b.dataset.mode; manualSel = []; return renderManual(); }
  if (b.dataset.g) { manualGrp = +b.dataset.g; return renderManual(); }
  if (b.dataset.kind) { const [a, c] = manualSel; if (a && c) admin({ op: 'deal', from: a, to: c, kind: b.dataset.kind }, 'Deal made'); manualSel = []; return renderManual(); }
  if (b.dataset.undo) { admin({ op: 'cancelDeal', deal: b.dataset.undo }); return; }
  if (b.dataset.purge) { admin({ op: 'purgeAway' }, 'Offline players removed'); return; }
  if (b.dataset.clear) {
    const g = +b.dataset.clear;
    if (clearArm.g === g && Date.now() - clearArm.at < 3000) {
      clearArm.g = null;
      admin({ op: 'clearGroup', grp: g }, 'Group ' + g + ' cleared');
    } else { clearArm.g = g; clearArm.at = Date.now(); }
    return renderManual();
  }
  if (b.dataset.accept) { admin({ op: 'accept', offer: b.dataset.accept }); return; }
  if (b.dataset.co) {
    const co = b.dataset.co;
    const t = ((S.view && S.view.teams) || []).find((x) => x.co === co);
    if (manualMode === 'claim') {
      const mine = ((S.view && S.view.teams) || []).find((x) => x.grp === manualGrp);
      const dealt = mine && mine.co && ((S.view && S.view.deals) || []).some((d) => d.a === mine.co || d.b === mine.co);
      if (!t && dealt) toast('Group ' + manualGrp + ' already has a deal.');
      else if (!t) admin({ op: 'claim', grp: manualGrp, co });
      else if (!t.size) admin({ op: 'unclaim', co });
      else toast('Taken by Group ' + t.grp);
    } else if (manualMode === 'deal') {
      manualSel = manualSel.includes(co) ? manualSel.filter((x) => x !== co) : [...manualSel, co].slice(-2);
    }
    renderManual();
  }
}
function toggleManual() { manualOpen = !manualOpen; manualSel = []; renderManual(); }
setInterval(() => { if (manualOpen) renderManual(); }, 1500);

/* ---------------- join card (J) ---------------- */
// The big QR and room code over any step, for late arrivals. It changes nothing in the game.
function setJoin(on) {
  joinOpen = !!on && !drillIntro() && demo === null && !!S.room;
  const el = $('#joinbox');
  el.hidden = !joinOpen;
  if (joinOpen) {
    el.innerHTML = `<div class="jbox"><div class="jqr"><div id="qr3"></div></div><div class="jtx"><div class="jl">Scan, or open</div><div class="ju">${hostHtml()}</div><div class="jl">Room code</div><div class="jc">${esc(S.room)}</div><div class="jk"><kbd>J</kbd> close</div></div></div>`;
    drawQR('#qr3', joinUrl(), 360);
    const g = gsap();
    if (g) g.fromTo('#joinbox .jbox', { opacity: 0, scale: 0.9 }, { opacity: 1, scale: 1, duration: 0.3, ease: 'back.out(1.6)' });
  } else el.innerHTML = '';
  hints();
}

/* ---------------- clock keys ---------------- */
// - cuts 30 s. When that would empty the clock (35 s or less left, running or paused) it takes a second press, and
// the window that ends then gets the buzzer like a normal time-up.
function cutTime() {
  if (S.step !== 3) return;
  const t = S.view && S.view.timer;
  const live = S.view && S.view.phase === 'deal';
  const left = timeLeftMs();
  if (live && cutNeedsConfirm(left)) {
    const paused = !!(t && t.paused);
    const msg = left <= 30000 ? (paused ? 'Press − again to empty the clock.' : 'Press − again to end the window now.') : 'Only ' + Math.ceil(left / 1000) + ' s left. Press − again to cut 30 s.';
    if (!confirmTwice('cut', msg)) return;
    if (left <= 30000 && !paused) cutAt = Date.now();
    return admin({ op: 'addTime', seconds: -30, confirm: true, endsAt: t && t.endsAt ? t.endsAt : null });
  }
  // not confirmed: the engine may refuse this cut if, applied late (a retried send), it would empty the clock
  admin({ op: 'addTime', seconds: -30, confirm: false, endsAt: t && t.endsAt ? t.endsAt : null });
}
function togglePause() {
  if (S.step !== 3) { toast('Pause works on the deal floor'); return; }
  const t = S.view && S.view.timer;
  // running an emptied paused clock ends the window at once: buzz for it
  if (t && t.paused && S.view.phase === 'deal' && timeLeftMs() <= 2000) cutAt = Date.now();
  admin({ op: 'togglePause' });
}

/* ---------------- keyboard ---------------- */
function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
}
const NAV_KEYS = ['ArrowRight', 'ArrowLeft', ' ', 'PageDown', 'PageUp', 'Enter'];
addEventListener('keyup', (e) => {
  keyGate.release(e.key);
  // Space and Enter on the question are handled on keydown; stop the browser pressing the focused button again
  if (choosing && (e.key === ' ' || e.key === 'Enter')) e.preventDefault();
});
addEventListener('blur', () => keyGate.reset());
document.addEventListener('visibilitychange', () => keyGate.reset());
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (bonusOpen()) {
    if (e.repeat && (k === 'Enter' || k === ' ')) e.preventDefault();
    return;
  }
  if (ending) { if (NAV_KEYS.includes(k) || k === 'Escape') e.preventDefault(); return; }
  if ($('#endDialog').open) return;
  if (k === 'Escape' && !manualOpen && !joinOpen && !choosing) {
    e.preventDefault(); if (!e.repeat) askEndGame(); return;
  }
  if (e.target.closest?.('#presentNav, #endGame') && ['Enter',' '].includes(k)) {
    if (e.repeat) e.preventDefault();
    return;
  }
  if (openingOptions || (S.started && document.body.classList.contains('cold-active'))) {
    if (['ArrowRight','PageDown','ArrowLeft','PageUp'].includes(k)) {
      e.preventDefault();
      if (keyGate.press(k, e.repeat)) navigateCold(k === 'ArrowRight' || k === 'PageDown');
    } else if (!e.repeat && k.toLowerCase() === 'f') toggleFull();
    else if (!e.repeat && ['+','='].includes(k)) adjustColdTime(30);
    else if (!e.repeat && ['-','_'].includes(k)) adjustColdTime(-30);
    return;
  }
  if (['endGame', 'rehearsalFill', 'awardBonus'].includes(e.target.id) && (k === 'Enter' || k === ' ')) {
    if (e.target.id === 'awardBonus' && e.repeat) e.preventDefault();
    return;
  }
  if (e.target.id === 'teamRankScroll' && [' ', 'PageDown', 'PageUp'].includes(k)) return;
  // one physical press is one action: a held key (or a clicker repeating PageDown) cannot confirm its own prompt
  // (navigation keys also wait for their keyup; other keys only skip auto-repeat, so a keyup lost to a fullscreen
  // switch can never lock them)
  const fresh = NAV_KEYS.includes(k) ? keyGate.press(k, e.repeat) : !e.repeat;
  if (!fresh && k !== '9' && k !== '0') { if (NAV_KEYS.includes(k)) e.preventDefault(); return; }
  if (!S.started) {
    if (['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'CapsLock', 'F5', 'F11', 'F12'].includes(k)) return;
    if (k === 'f' || k === 'F') { toggleFull(); return; }
    if (choosing) {
      // two buttons: arrows move between them, Enter or Space presses the gold one, Escape closes the question
      if (k === 'Escape') { hideChoice(); document.documentElement.classList.remove('go1'); e.preventDefault(); return; }
      if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); choiceFocus('resume'); return; }
      if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); choiceFocus('new'); return; }
      // a presentation clicker: Back (PageUp) switches buttons, Next (PageDown) presses the gold one like Enter
      if (k === 'PageUp') { e.preventDefault(); choiceFocus(choosing.focus === 'new' ? 'resume' : 'new'); return; }
      if (k === 'Enter' || k === ' ' || k === 'PageDown') {
        e.preventDefault();
        if (Date.now() - choosing.at < 250) return;   // the press that opened the question, bouncing
        const ae = document.activeElement;
        const which = ae && ae.id === 'ch-new' ? 'new' : ae && ae.id === 'ch-resume' ? 'resume' : choosing.focus;
        $(which === 'new' ? '#ch-new' : '#ch-resume').click();
      }
      return;
    }
    if (k === 'Escape') return;
    e.preventDefault();
    if (demo === null) pressStart();
    return;
  }
  sound.unlock();
  if (joinOpen && (k === 'Escape' || k === 'j' || k === 'J')) { e.preventDefault(); setJoin(false); return; }
  // the manual panel is open: the arrows, Space and Enter must not move the game behind it
  if (manualOpen && NAV_KEYS.includes(k)) { e.preventDefault(); toast('Close the panel first (M)'); return; }
  if (k === 'ArrowRight' || k === ' ' || k === 'PageDown' || k === 'Enter') { e.preventDefault(); next(); }
  else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); back(); }   // no Backspace: too easy to hit
  else if (k === 'j' || k === 'J') setJoin(true);
  else if (k === 'p' || k === 'P') togglePause();
  else if (k === '+' || k === '=') { if (S.step === 3) admin({ op: 'addTime', seconds: 30 }); }
  else if (k === '-' || k === '_') cutTime();
  else if (k === 'm' || k === 'M') toggleManual();
  else if (k === 'd' || k === 'D') S.actions.bots();
  else if (k === 'f' || k === 'F') toggleFull();
  else if (k === 'v' || k === 'V') { const m = sound.toggleMute(); toast(m ? 'Sound OFF' : 'Sound ON'); corners(); }
  else if (k === '9') toast('Volume ' + Math.round(sound.setVolume(sound.volume() - 0.1) * 100) + '%');
  else if (k === '0') toast('Volume ' + Math.round(sound.setVolume(sound.volume() + 0.1) * 100) + '%');
  else if (k === 'h' || k === 'H') { S.hintsOn = !S.hintsOn; hints(); }
  else if (k === 'Escape' && manualOpen) toggleManual();
});
addEventListener('click', () => { if (S.started) sound.unlock(); });
addEventListener('resize', fit);

/* ---------------- demo mode ---------------- */
function demoDrillStage(stage) {
  S.view.drill.stage = stage;
  S.view.drill.revealed = stage === 'released';
  const url = new URL(location.href);
  url.searchParams.set('drill', stage);
  history.replaceState(null, '', url);
  render();
}
function demoView() {
  const groups = parseInt(qs('groups'), 10) || 9;
  const seed = parseInt(qs('seed'), 10) || 3;
  const v = safe(() => E.fakeGame(DATA, { step: demo, groups, seed, progress: parseFloat(qs('progress')) || 0.45 }), null);
  if (!v) return null;
  v.step = demo;
  if (v.drill) {
    v.drill.stage = ['open', 'released'].includes(qs('drill')) ? qs('drill') : 'intro';
    v.drill.revealed = v.drill.stage === 'released';
  }
  v.timer = { endsAt: Date.now() + 167000, paused: qs('paused') === '1', left: 167000, seconds: CONFIG.dealSeconds };
  if (qs('low') === '1') v.timer.endsAt = Date.now() + 21000;
  v.now = Date.now();
  return v;
}
const qs = (k) => new URLSearchParams(location.search).get(k);

// ?demo=3&anim=1 loops a scripted run of floor events so every animation can be seen without a server.
function animLoop(base) {
  let evId = 5000;
  const clone = () => JSON.parse(JSON.stringify(base));
  const run = () => {
    const v = clone();
    v.deals = []; v.offers = []; v.ballots = []; v.events = []; v.recentOffers = []; v.recentBallots = [];
    v.counts = { ...v.counts, deals: 0 };
    const teamOn = (co, grp) => {
      let t = v.teams.find((x) => x.co === co);
      if (!t) { t = { grp, co, name: nameOf(co), size: 3, connected: 3, members: [], deal: null, voting: null, incoming: [], checks: 0 }; v.teams.push(t); }
    };
    ['nike', 'waymo', 'dutch-bros', 'pepsico', 'netflix', 'spotify'].forEach((c, i) => teamOn(c, i + 1));
    v.teams = v.teams.filter((t) => ['nike', 'waymo', 'dutch-bros', 'pepsico', 'netflix', 'spotify', 'skims', 'uber', 'celsius', 'coca-cola'].includes(t.co) || !t.co);
    S.view = v;
    S.prev = v;
    const push = (ev) => { ev.id = ++evId; ev.ts = Date.now(); v.events.push(ev); dispatchEvent(ev); screens[S.step].update && screens[S.step].update(); };
    const at = (s, fn) => sceneLater(fn, s * 1000);
    const ballot = (id, co, from, to, kind, yes, no, total = 3) => {
      v.ballots = v.ballots.filter((b) => b.id !== id);
      v.ballots.push({ id, type: 'propose', grp: 1, co, from, to, kind, role: 'ceo', yes, no, total, at: Date.now(), expiresAt: Date.now() + 15000, status: 'open' });
    };
    const endBallot = (id) => { v.ballots = v.ballots.filter((b) => b.id !== id); };
    const mkDeal = (id, a, b, kind) => {
      const s = { fit: 30, matches: [], audience: false, share: 1, cost: 0, risks: [], blocked: false, value: 10, outcome: 'success', real: null };
      v.deals.push({ id, a, b, kind, label: kindLabel(kind), ga: 1, gb: 2, house: false, at: Date.now(), revealed: false, score: s });
      v.counts.deals = v.deals.length;
    };
    // BUY with a coin shower
    at(0.6, () => { ballot('x1', 'nike', 'nike', 'skims', 'buy', 1, 0); push({ type: 'propose', ballot: 'x1', grp: 1, co: 'nike', to: 'skims', kind: 'buy', text: 'Nike wants to BUY Skims. Team is voting.' }); });
    at(1.6, () => { ballot('x1', 'nike', 'nike', 'skims', 'buy', 2, 0); push({ type: 'vote', ballot: 'x1', yes: true, grp: 1, co: 'nike', text: 'A YES from Group 1.' }); });
    at(2.6, () => { ballot('x1', 'nike', 'nike', 'skims', 'buy', 2, 1); push({ type: 'vote', ballot: 'x1', yes: false, grp: 1, co: 'nike', text: 'A NO from Group 1.' }); });
    at(3.4, () => { endBallot('x1'); v.offers.push({ id: 'ox1', from: 'nike', to: 'skims', kind: 'buy', status: 'pending' }); push({ type: 'voteResult', passed: true, grp: 1, co: 'nike', text: 'Group 1 votes YES (2 to 1).' }); push({ type: 'offer', from: 'nike', to: 'skims', kind: 'buy', text: 'Nike offers to BUY Skims.' }); });
    at(5.2, () => { v.offers = []; mkDeal('dx1', 'nike', 'skims', 'buy'); push({ type: 'accepted', from: 'nike', to: 'skims', kind: 'buy', text: 'Skims says yes to Nike.' }); push({ type: 'deal', a: 'nike', b: 'skims', kind: 'buy', text: 'Nike + Skims: BUY.' }); });
    // TEAM UP handshake
    at(7.4, () => { v.offers.push({ id: 'ox2', from: 'waymo', to: 'uber', kind: 'contract', status: 'pending' }); push({ type: 'offer', from: 'waymo', to: 'uber', kind: 'contract', text: 'Waymo offers to sign a contract with Uber.' }); });
    at(9.0, () => { v.offers = []; mkDeal('dx2', 'waymo', 'uber', 'contract'); push({ type: 'accepted', from: 'waymo', to: 'uber', kind: 'contract', text: 'Uber says yes to Waymo.' }); push({ type: 'deal', a: 'waymo', b: 'uber', kind: 'contract', text: 'Waymo + Uber: Contract.' }); });
    // MERGE fuse
    at(11.2, () => { v.offers.push({ id: 'ox3', from: 'dutch-bros', to: 'celsius', kind: 'merge', status: 'pending' }); push({ type: 'offer', from: 'dutch-bros', to: 'celsius', kind: 'merge', text: 'Dutch Bros offers to MERGE with Celsius.' }); });
    at(12.6, () => { v.offers = []; mkDeal('dx3', 'dutch-bros', 'celsius', 'merge'); push({ type: 'accepted', from: 'dutch-bros', to: 'celsius', kind: 'merge', text: 'Celsius says yes to Dutch Bros.' }); push({ type: 'deal', a: 'dutch-bros', b: 'celsius', kind: 'merge', text: 'Dutch Bros + Celsius: MERGE.' }); });
    // BLOCKED gavel
    at(15.4, () => { mkDeal('dx4', 'pepsico', 'coca-cola', 'buy'); Object.assign(v.deals[v.deals.length - 1].score, { blocked: true, outcome: 'failed' }); push({ type: 'deal', a: 'pepsico', b: 'coca-cola', kind: 'buy', text: 'PepsiCo + Coca-Cola: BUY.' }); push({ type: 'blocked', a: 'pepsico', b: 'coca-cola', kind: 'buy', text: 'Regulators block PepsiCo + Coca-Cola.' }); });
    at(19.5, () => { render(); run(); });
  };
  run();
}

/* ---------------- desktop shortcut start (?go=1) ---------------- */
// The desktop shortcut opens /present?go=1 (class) or ?go=1&bots=1 (practice): no START screen, straight to the
// join QR. Practice always makes a fresh room with bots. Class (goChoice in logic.js): a fresh room, or the saved
// class room quietly while it is still on Join (a relaunch while students scan), or the Resume or New game card when
// the saved room is past Join or has deals (Enter picks the gold button: Resume for a crash mid-class). Either way
// go=1 leaves the address, so a refresh (F5) shows the normal START screen and its New game.
let goUnlockArmed = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One start at a time across this browser's windows (a second double-click opens a second window): the second
// waits, then finds the room the first just saved and resumes it. Web Locks where the browser has them (https,
// localhost); a localStorage claim on a plain http Wi-Fi address, where they are missing.
async function startLock(fn) {
  try {
    if (navigator.locks && navigator.locks.request) return await navigator.locks.request('df-present-start', fn);
  } catch (e) { /* fall through to the claim */ }
  const me = Math.random().toString(36).slice(2);
  const read = () => safe(() => JSON.parse(lsGet(LOCK_KEY) || 'null'), null);
  const until = Date.now() + 20000;
  while (Date.now() < until) {
    const c = read();
    if (!c || !c.at || Date.now() - c.at > 20000) {
      lsSet(LOCK_KEY, JSON.stringify({ id: me, at: Date.now() }));
      await sleep(150);
      const c2 = read();
      if (c2 && c2.id === me) break;
    }
    await sleep(250);
  }
  try { return await fn(); } finally { const c = read(); if (c && c.id === me) lsDel(LOCK_KEY); }
}
function finishGoStart() {
  goPending = false;
  finishExit();
}
async function goStart(bots) {
  try { await goStartNow(bots); } finally { finishGoStart(); }
}
async function goStartNow(bots) {
  if (!goUnlockArmed) {
    goUnlockArmed = true;
    // without the launcher's autoplay flag the browser keeps sound off until the first key or click
    const once = () => { sound.unlock(); sound.replayMusic(); removeEventListener('keydown', once, true); removeEventListener('pointerdown', once, true); };
    addEventListener('keydown', once, true);
    addEventListener('pointerdown', once, true);
  }
  // a reload after this shows the normal START screen (Resume or New game), never a second silent start
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
  if (bots) {
    // a live class room is set aside, not forgotten: the class shortcut can bring it back
    const r = savedRoom();
    if (isClassRoom(r, Date.now())) lsSet(CLASS_KEY, JSON.stringify(r));
    return startLock(() => startGame({ fresh: true, bots: true }));
  }
  return startLock(async () => {
    if (ending) return;
    const stashed = await takeClassStash();
    if (ending) return;
    const r = savedRoom();
    if (!r) return classStart({ fresh: true });
    const info = stashed ? stashed.info : await roomInfo(r.room).catch(() => null);
    if (ending) return;
    const c = goChoice(info, r, Date.now());
    if (c === 'ask') return showChoice(r, info && info.exists !== false ? info : null, {}, 'saved');
    return classStart({ fresh: c === 'new' });
  });
}
// The Practice shortcut set a class room aside (CLASS_KEY). While the saved room is not a class room, the class
// shortcut brings it back before it chooses (classStash in logic.js). START never does: it keeps this window's room.
// The stash is dropped only once the answer is clear; a room that cannot be checked comes back too, and the Resume or
// New game card asks.
// Returns { info } (what was read for the room now saved, null: cannot tell) when it came back, else null.
async function takeClassStash() {
  const stash = safe(() => JSON.parse(lsGet(CLASS_KEY) || 'null'), null);
  if (!stash) return null;
  const r = savedRoom();
  let a = classStash(r, stash, undefined, Date.now());
  let si = null;
  if (a === 'check') {
    $('#resumeInfo').textContent = 'Checking game ' + stash.room + '...';
    si = await roomInfo(stash.room).catch(() => null);
    a = classStash(r, stash, si, Date.now());
  }
  if (ending || a === 'keep') return null;
  lsDel(CLASS_KEY);
  if (a !== 'use' && a !== 'ask') return null;
  lsSet(ROOM_KEY, JSON.stringify(stash));
  return { info: a === 'use' ? si : null };
}

/* ---------------- boot ---------------- */
async function boot() {
  installImageHooks();
  if (gsap()) { document.documentElement.classList.add('gsap'); try { window.gsap.ticker.lagSmoothing(0); } catch (e) { /* ignore */ } }
  fit();
  dust();
  $('#manual').addEventListener('click', manualClick);
  setupBonus();
  for (const [id,seconds] of [['#moreVote',30],['#lessVote',-30]]) {
    $(id).onclick = () => adjustColdTime(seconds);
  }
  $('#pourBtn').onclick = () => {
    const video = $('#storyArt video');
    if (video) playPour(video);
  };
  $('#endGame').addEventListener('click', askEndGame);
  const endDialog = $('#endDialog');
  endDialog.addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'end') return;
    e.preventDefault();
    endGame();
    endDialog.close('end');
  });
  $('#rehearsalFill').addEventListener('click', (e) => {
    fillOnNext = !fillOnNext;
    e.target.setAttribute('aria-pressed', String(fillOnNext));
    e.target.textContent = 'Auto-fill on Next: ' + (fillOnNext ? 'On' : 'Off');
  });
  setInterval(mainTick, 250);
  const ready = () => {
    window.__dealFloor = { S, goStep, next, back, startGame, setJoin, applyView, render, stats: () => ({ lastBuzzAt, cutAt, presenterEndAt, navStepAt, cardAt }) };
    document.documentElement.classList.add('present-ready');
  };
  // the START, Practice and New game buttons work at once: a stalled art manifest must never leave them dead
  if (demo === null) {
    migrateSaved();
    buildStart();
    if (!savedRoom() && !backupUsable(backupRoom(), Date.now()) && !(qs('go') === '1' && lsGet(CLASS_KEY)) && qs('bots') !== '1' && qs('autostart') !== '1') classStart({ fresh: true });
    hints();
    corners();
    ready();
  }
  // art in the background, with a deadline (art.js): every picture has a fallback until it arrives
  await loadManifests();
  applyBackgrounds();
  const sv = motionUrl('motion.stage');
  if (sv) {
    const v = document.createElement('video');
    v.className = 'stagev';
    v.src = sv; v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
    v.addEventListener('error', () => v.remove());
    v.addEventListener('playing', () => $('#stage').classList.add('hasvid'));
    $('#bg').prepend(v);
    const p = v.play();
    if (p && p.catch) p.catch(() => v.remove());
  }
  loadAudio();
  if (demo !== null) {
    S.started = true;
    S.room = 'DEMO';
    $('#start').hidden = true;
    const v = demoView();
    if (v) { S.view = v; lastGen = v.gen; lastEv = Math.max(0, ...(v.events || []).map((e) => e.id)); }
    S.step = demo;
    if (demo === 4) {
      const n = revealOrder().length;
      const d = qs('deal');
      S.revealIdx = d === 'end' ? n : clamp(parseInt(d, 10) || 0, 0, n);
    }
    render();
    FX.preloadMotion();
    ready();
    if (animDemo && demo === 3) animLoop(v);
    return;
  }
  startArt();
  // a screen already up (START pressed before the art arrived) is drawn again with its pictures
  if (S.started && S.step === 0 && screens[0].update) screens[0].update();
  if (goPending && (openingOptions || ending)) {
    history.replaceState(null, '', location.pathname);
    finishGoStart();
  } else if (goPending) goStart(qs('bots') === '1');
  else if (!ending && qs('autostart') === '1') startGame({ bots: qs('bots') === '1' });
  else if (qs('choice') === '1') { const r = savedRoom(); if (r) roomInfo(r.room).then((info) => showChoice(r, info && info.exists !== false ? info : null, {}, 'saved')); }
}
boot();
