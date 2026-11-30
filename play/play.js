// THE DEAL FLOOR: student phone app (SPEC sections 2 and 5). Plain ES modules, no build step.
// The server view is the truth: this file only draws it, sends messages, and keeps a few local UI choices.
import { cases } from '../shared/cold-open.js';
import { DRILL } from '../shared/data.js';
import * as SHARED_DATA from '../shared/data.js';
import { h, store, buzz, HAP, clock, fmtTime, serverNow } from './ui.js';
import { loadManifest, onManifest, artUrl } from './art.js';
import * as S from './screens.js';
import * as L from './logic.js';

const params = new URLSearchParams(location.search);
const demoName = params.get('demo');
const mockMode = params.get('mock') === '1';
const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
let room = normCode(params.get('r') || params.get('room'));

const app = document.getElementById('app');
const phoneHelp = document.getElementById('phoneHelp');
const DRILL_KEYS = ['acquire', 'merge', 'ally'];

// ---------- state ----------
let view = null;
let lastSeq = { gen: -1, seq: -1 };
let status = 'connecting';
let statusSince = Date.now();
let conn = null;
let session = 0;
let entryTimer = null;
let joinAttempt = null;
let coldAttempt = null;
let acknowledgedColdChoice = null;
let client = null;
let phoneId = null;
let baseKey = null;
let sheetKey = null;
let prevTicks = {};
let pointerDown = false;
let renderFrame = null;
let renderTimer = null;
let demoStatus = null;

const ui = {
  tab: null, code: '', codeError: '', lastRoom: null, noRoom: false, slow: false,
  propose: null, pickSheet: null, checkSheet: null,
  claiming: false, checking: false, voting: null, joining: null, sending: null, sendTok: null, proposing: false, changeGroup: false,
  drill: { step: 'intro', picks: {}, edit: false, gen: null },
  roleSeenDemo: true,
  dealKnown: null,   // {gen, co, deal}: did this team have a deal when the deal floor closed
};

// ---------- toast ----------
let toastEl = null;
function toast(text, kind, ms) {
  if (toastEl) toastEl.remove();
  toastEl = h('div', { class: 'toast ' + (kind || ''), role: 'status' }, text);
  document.body.append(toastEl);
  const mine = toastEl;
  setTimeout(() => { mine.classList.add('out'); setTimeout(() => mine.remove(), 300); }, ms || 2600);
}

// ---------- what just happened to my team's offer (view.log) ----------
// A vote or offer can end while the phone just drops back to "Make an offer". Say why, and what to do next.
const coName = (id) => { const c = SHARED_DATA.COMPANIES.find((x) => x.id === id); return c ? c.name : 'They'; };
let logSeen = { gen: null, id: 0 };
let myVotes = [];   // this phone's votes (logic.js rememberVote), to explain a tie the CEO broke
let inSeen = { gen: null, co: null, list: [] };   // offers to my team open in the last view (logic.js offerGoneLine)
function logToasts(v) {
  const log = Array.isArray(v.log) ? v.log : [];
  const top = log.reduce((m, e) => Math.max(m, e.id || 0), 0);
  const co = (v.team && v.team.co) || null;
  const inNow = v.phase === 'deal' && v.floor ? (v.floor.incoming || []).filter(Boolean).map((b) => ({ id: b.id, from: b.from })) : [];
  const inPrev = inSeen.gen === v.gen && inSeen.co === co ? inSeen.list : [];
  inSeen = { gen: v.gen, co, list: inNow };
  if (logSeen.gen !== v.gen) { logSeen = { gen: v.gen, id: top }; myVotes = []; return; }   // first view: old news, no toast
  const fresh = log.filter((e) => e.id > logSeen.id);
  logSeen.id = Math.max(logSeen.id, top);
  if (v.phase !== 'deal' || !co) return;
  // an offer to us that ended with no vote of ours (a log that may have dropped events never reads as "took back")
  const gap = log.length >= 8 && fresh.length >= log.length;
  const gone = L.offerGoneLine(gap ? [] : inPrev, v, fresh, coName);
  if (!fresh.length && !gone) return;
  const mine = co;
  const accepted = fresh.some((e) => e.type === 'accepted' && e.from === mine);
  let msg = null;
  for (const e of fresh) {
    if (e.type === 'voteResult' && e.ballotType === 'propose' && e.from === mine) {
      if (!e.passed) msg = { text: 'Your team said NO. Make another offer.', kind: 'bad', hap: HAP.meh };
      else if (L.tieOverruled(e, L.myVoteOn(myVotes, e))) {
        msg = { text: L.TIE_TOAST + (!accepted && !v.deal ? ' Offer sent to ' + coName(e.to) + '.' : ''), kind: '', hap: HAP.pick };
      } else if (!accepted && !v.deal) msg = { text: 'Team said YES! Offer sent to ' + coName(e.to) + '.', kind: 'good', hap: HAP.pick };
    } else if (e.type === 'voteResult' && e.ballotType === 'incoming' && e.to === mine && L.tieOverruled(e, L.myVoteOn(myVotes, e))) {
      msg = { text: L.TIE_TOAST, kind: '', hap: HAP.pick };
    } else if (e.type === 'voteResult' && e.ballotType === 'incoming' && e.to === mine && !e.passed) {
      msg = { text: 'Your team said no to ' + coName(e.from) + '.', kind: '', hap: HAP.meh };
    } else if (e.type === 'declined' && e.from === mine) {
      msg = { text: coName(e.to) + ' said no. Try someone else.', kind: 'bad', hap: HAP.fail };
    } else if (e.type === 'expired' && e.from === mine && e.why !== 'window' && !v.deal) {
      msg = e.why === 'taken'
        ? { text: coName(e.to) + ' made another deal. Try someone else.', kind: 'bad', hap: HAP.fail }
        : { text: 'Your offer ran out. Try again.', kind: 'bad', hap: HAP.fail };
    } else if (e.type === 'voteCancelled' && e.from === mine && !v.deal) {
      msg = e.why === 'held'
        ? { text: coName(e.to) + ' is saved for a group with no company. Try a group.', kind: 'bad', hap: HAP.fail }
        : { text: coName(e.to) + ' made another deal. Try someone else.', kind: 'bad', hap: HAP.fail };
    }
  }
  if (!msg && gone) msg = { text: gone, kind: '', hap: HAP.meh };
  if (msg) { toast(msg.text, msg.kind, 3200); buzz(msg.hap); }
}

// ---------- drill persistence ----------
const drillKey = () => 'df-drill-' + room;
function loadDrill(gen) {
  const d = store.getJSON(drillKey(), null);
  if (d && d.gen === gen && d.picks) {
    ui.drill = { step: d.step || 'intro', picks: d.picks, edit: false, gen };
  } else {
    ui.drill = { step: 'intro', picks: {}, edit: false, gen };
  }
}
function saveDrill() {
  if (demoName) return;
  store.setJSON(drillKey(), { gen: ui.drill.gen, step: ui.drill.step, picks: ui.drill.picks });
}

// ---------- did this team make a deal? (for the reveal's "eyes up" card) ----------
// The reveal view has no deal for a team until its deal is shown, so remember what the deal floor said.
// dealLive: connected without a break since the last deal-floor view (onStatus clears it).
const dealKey = () => 'df-deal-' + room;
let dealLive = false;
function rememberDeal(v) {
  const m = L.dealMemo(v);
  let next = ui.dealKnown;
  if (m) { next = m; dealLive = true; }
  else if (v.phase === 'reveal') {
    if (!next && !demoName) {
      const d = store.getJSON(dealKey(), null);   // a reload mid-reveal: what this phone saw before
      if (d && typeof d === 'object') next = d;
    }
    next = L.confirmDeal(next, v, dealLive);
  }
  const old = ui.dealKnown;
  if (next === old) return;
  ui.dealKnown = next;
  if (!demoName && next && (!old || old.gen !== next.gen || old.co !== next.co || old.deal !== next.deal || old.sure !== next.sure)) store.setJSON(dealKey(), next);
}

// ---------- role card seen ----------
const roleKey = () => 'df-role-' + room;
// The card shows again only when this phone gets a role it has not seen yet in this game. A late joiner can
// take a role away (tabs just shrink); that alone must not pop the card over the deal floor.
// Seen roles live in memory first: with blocked storage (Block all cookies, some in-app browsers) a phone
// must still be able to dismiss the card. localStorage only carries it over a reload.
let memSeen = { key: null, roles: [] };
const seenKey = () => room + ':' + ((view && view.gen) || 0);
function seenRoles() {
  if (!view) return [];
  const d = store.getJSON(roleKey(), null);
  const stored = d && typeof d === 'object' && d.gen === (view.gen || 0) && Array.isArray(d.roles) ? d.roles : [];
  return L.mergeSeen(memSeen.key === seenKey() ? memSeen.roles : [], stored);
}
function markRolesSeen(roles) {
  if (!view) return;
  const all = L.mergeSeen(seenRoles(), roles || []);
  memSeen = { key: seenKey(), roles: all };
  store.setJSON(roleKey(), { gen: view.gen || 0, roles: all });
}
function needsRoleCard() {
  if (!view || !view.me || !view.team || !view.team.co) return false;
  if (demoName) {
    if (!['team', 'floor', 'vote', 'deal'].includes(view.screen) || L.ballotOpen(view)) return false;
    return !ui.roleSeenDemo;
  }
  return L.roleCardMode(view, seenRoles()) === 'card';
}
// A new role after the first card (roles shift when a teammate joins or drops) is a toast, not a full-screen card.
const ROLE_NAMES = { ceo: 'CEO', cfo: 'CFO', dd: 'Due Diligence', integ: 'Integration Lead', board: 'Board Member' };
function roleToasts() {
  if (demoName || !view || !view.me) return;
  const seen = seenRoles();
  if (L.roleCardMode(view, seen) !== 'toast') return;
  const fresh = (view.me.roles || []).filter((r) => !seen.includes(r));
  markRolesSeen(view.me.roles);
  const names = fresh.map((r) => ROLE_NAMES[r] || r);
  toast('New role: ' + names.join(' + ') + '. See its tab.', 'good', 3600);
}

// ---------- actions ----------
async function send(msg) {
  if (demoName) { toast('Demo: nothing is sent.'); return { ok: true, demo: true }; }
  if (!conn) return { ok: false, reason: 'Not connected yet.' };
  try {
    const r = await conn.send(msg);
    return r || { ok: true };
  } catch (e) {
    return { ok: false, reason: 'Not connected. Trying again...' };
  }
}
function fail(r) {
  if (r && r.ok === false) { toast(r.reason || 'Something went wrong. Try again.', 'bad'); buzz(HAP.error); }
}
// A send that stalls on bad Wi-Fi must not leave a button dead: after 10 s the busy flag lets go (join and vote
// do the same). `still()` says the flag is still this send's; `clear()` lets go of it.
const RELEASE_MS = 10000;
function release(still, clear) {
  setTimeout(() => { if (still()) { clear(); render(); } }, RELEASE_MS);
}

function clearTransient(keepHelp = false) {
  cancelRender();
  toastEl?.remove();
  toastEl = null;
  celebration?.remove();
  celebration = null;
  sentOffer = null;
  joinAttempt = coldAttempt = null;
  acknowledgedColdChoice = null;
  Object.assign(ui, {
    propose: null, pickSheet: null, checkSheet: null,
    claiming: false, checking: false, voting: null, joining: null,
    sending: null, sendTok: null, proposing: false, changeGroup: false,
  });
  ui.drill.edit = false;
  prevTicks = {};
  baseKey = sheetKey = null;
  if (phoneHelp.open && !keepHelp) phoneHelp.close();
}

function closeConnection() {
  session++;
  const old = conn;
  conn = null;
  window.__conn = null;
  old?.close();
  clearTimeout(noRoomTimer);
  clearTimeout(entryTimer);
}

function forgetClosedRoom() {
  if (store.getJSON('df-room', null)?.code === room) {
    store.del('df-room');
    ui.lastRoom = null;
  }
}

function resetRoom() {
  closeConnection();
  clearTransient();
  view = window.__dfView = null;
  lastSeq = { gen: -1, seq: -1 };
  status = 'connecting';
  statusSince = Date.now();
  phoneId = null;
  pointerDown = false;
  logSeen = { gen: null, id: 0 };
  inSeen = { gen: null, co: null, list: [] };
  myVotes = [];
  dealLive = false;
  ui.tab = null;
  ui.dealKnown = null;
  ui.drill = { step: 'intro', picks: {}, edit: false, gen: null };
}

const act = {
  // entry
  key(l) {
    if (ui.code.length >= 4) return;
    buzz(HAP.tap);
    ui.code += l; ui.codeError = '';
    if (ui.code.length === 4) entryTimer = setTimeout(() => act.useRoom(ui.code), 180);
    render();
  },
  keyBack() { clearTimeout(entryTimer); buzz(HAP.tap); ui.code = ui.code.slice(0, -1); ui.codeError = ''; render(); },
  useRoom(code) {
    const c = normCode(code);
    if (c.length !== 4) return;
    if (demoName) { toast('Demo: would join room ' + c); return; }
    try { history.replaceState(null, '', '?r=' + c); } catch (e) { /* ignore */ }
    room = c; ui.code = ''; ui.noRoom = false; ui.slow = false;
    boot();
  },
  changeRoom() {
    resetRoom();
    forgetClosedRoom();
    room = ''; ui.noRoom = false; ui.slow = false; ui.code = '';
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    render();
  },
  // "Check XXXX again" after a real not-found answer: open a fresh connection (the old one was told the room is gone).
  retry() { ui.noRoom = false; ui.slow = false; boot(); },
  reload() { try { location.reload(); } catch (e) { /* ignore */ } },
  // setup
  async join(g) {
    buzz(HAP.pick);
    ui.joining = g; render();
    const mine = joinAttempt = {};
    setTimeout(() => {
      if (joinAttempt === mine) { ui.joining = null; render(); }
    }, 6000);
    const r = await send({ t: 'join', grp: g });
    if (joinAttempt !== mine) return;
    if (!r.ok) { joinAttempt = null; ui.joining = null; fail(r); render(); }
    // the new view may have come first (it does on long-poll) and drawn the picker again: redraw now
    else if (!demoName) { ui.changeGroup = false; schedule(); }
  },
  startChangeGroup() { ui.changeGroup = true; ui.pickSheet = null; render(); },
  cancelChangeGroup() { ui.changeGroup = false; render(); },
  askPick(co) {
    const p = view && view.pick && (view.pick.companies || []).find((c) => c.co === co);
    if (p && p.taken) return;
    buzz(HAP.tap); ui.pickSheet = co; render();
  },
  closeSheet() { ui.pickSheet = null; ui.checkSheet = null; render(); },
  async claim(co) {
    buzz(HAP.pick);
    const mine = {};
    ui.claiming = mine; render();
    release(() => ui.claiming === mine, () => { ui.claiming = false; });
    const r = await send({ t: 'claim', co });
    if (ui.claiming !== mine) return;   // released by the timer: the sheet already came back to life
    ui.claiming = false;
    if (!r.ok) fail(r);
    ui.pickSheet = null; render();
  },
  dismissRole() {
    if (demoName) ui.roleSeenDemo = true;
    else if (view && view.me) markRolesSeen(view.me.roles);
    buzz(HAP.tap); render();
    showIntel();
  },
  setTab(r) { buzz(HAP.tap); ui.tab = r; render(); },
  // propose
  startPropose() { buzz(HAP.tap); ui.propose = { step: 'company' }; render(); },
  cancelPropose() { ui.propose = null; render(); },
  proposeTo(co) { buzz(HAP.tap); ui.propose = { step: 'kind', to: co }; render(); },
  proposeBack() {
    const p = ui.propose;
    if (!p) return;
    ui.propose = p.step === 'ally' ? { step: 'kind', to: p.to } : { step: 'company' };
    render();
  },
  pickKind(kind) {
    buzz(HAP.tap);
    if (kind === 'team') { ui.propose = { step: 'ally', to: ui.propose.to, kind: 'team' }; render(); return; }
    act.send(kind);
  },
  async send(kind) {
    const p = ui.propose;
    if (!p || !p.to || ui.proposing) return;
    buzz(HAP.pick);
    const mine = {};
    ui.proposing = mine;
    release(() => ui.proposing === mine, () => { ui.proposing = false; });
    const sent = { to: p.to, gen: view && view.gen, logId: L.maxLogId(view), at: Date.now() };
    const r = await send({ t: 'propose', to: p.to, kind });
    if (ui.proposing !== mine) return;
    ui.proposing = false;
    if (!r.ok) { fail(r); return; }
    ui.propose = null;
    // The toast waits for the view: a team vote, an offer sent at once (a phone alone in its group), or a deal made
    // at once by the Computer (no toast: the Deal made screen speaks). logic.js offerSentToast decides.
    if (!r.demo) { sentOffer = sent; sentToast(); }
    render();
  },
  async vote(id, yes) {
    if (ui.voting && ui.voting.id === id) return;
    buzz(HAP.vote);
    ui.voting = { id, yes: !!yes };
    if (view && view.vote && view.vote.id === id) myVotes = L.rememberVote(myVotes, view.vote, yes);
    render();
    const mine = ui.voting;
    setTimeout(() => { if (ui.voting === mine) { ui.voting = null; render(); } }, 5000);
    const r = await send({ t: 'vote', yes, ballot: id });
    if (ui.voting !== mine) return;
    if (!r.ok) { ui.voting = null; myVotes = myVotes.filter((x) => x.id !== id); fail(r); render(); }
    else if (demoName) { ui.voting = null; render(); }
  },
  askCheck(co) { buzz(HAP.tap); ui.checkSheet = co; render(); },
  async investigate(co) {
    buzz(HAP.pick);
    const mine = {};
    ui.checking = mine; render();
    release(() => ui.checking === mine, () => { ui.checking = false; });
    const r = await send({ t: 'investigate', co });
    if (ui.checking !== mine) return;
    ui.checking = false; ui.checkSheet = null;
    if (!r.ok) fail(r);
    render();
  },
  // drill
  drillGo(step) {
    buzz(HAP.tap);
    ui.drill.step = step; saveDrill(); render();
  },
  drillPick(step, side, i) {
    buzz(HAP.vote);
    const p = ui.drill.picks[step] || {};
    p[side] = i;
    ui.drill.picks[step] = p;
    saveDrill(); render();
  },
  async drillSend(final) {
    if (view?.drill?.stage === 'intro' || view?.drill?.answer || !S.drillDone(ui) || ui.sending) return;
    buzz(HAP.pick);
    const mine = {};
    ui.sending = final; ui.sendTok = mine; render();
    release(() => ui.sendTok === mine, () => { ui.sending = null; ui.sendTok = null; });
    const picks = {};
    for (const k of DRILL_KEYS) picks[k] = { pro: ui.drill.picks[k].pro, con: ui.drill.picks[k].con };
    const r = await send({ t: 'drill', picks, final });
    if (ui.sendTok !== mine) return;   // released by the timer
    ui.sending = null; ui.sendTok = null;
    if (!r.ok) { fail(r); render(); return; }
    ui.drill.edit = false; ui.drill.step = 'final'; saveDrill();
    render();
  },
  drillChange() {
    if (view?.drill?.answer) return;
    // The server may publish the submitted pick before its acknowledgement arrives.
    // Once editing resumes, that acknowledgement belongs to the previous submission.
    ui.sendTok = null;
    ui.sending = null;
    buzz(HAP.tap);
    const sp = view && view.drill && view.drill.picks;
    if (sp && !S.drillDone(ui)) ui.drill.picks = JSON.parse(JSON.stringify(sp));
    ui.drill.edit = true; ui.drill.step = 'final'; render();
  },
};

// ---------- "your offer went out" toast (see act.send) ----------
let sentOffer = null;
function sentToast() {
  if (!sentOffer) return;
  if (Date.now() - sentOffer.at > 8000) { sentOffer = null; return; }
  const t = L.offerSentToast(sentOffer, view);
  if (t === undefined) return;   // the views do not show the offer yet
  sentOffer = null;
  if (t) toast(t, 'good');
}

// ---------- view handling ----------
function onView(v) {
  if (!v || typeof v !== 'object') return;
  if (v.gen === lastSeq.gen && typeof v.seq === 'number' && v.seq < lastSeq.seq) return; // old
  if (view?.screen === 'ended') return;
  const genChanged = view && v.gen !== view.gen;
  const boundary = view && (genChanged || v.phase !== view.phase || v.screen === 'ended'
    || v.coldOpen?.stage !== view.coldOpen?.stage || v.drill?.stage !== view.drill?.stage
    || v.drill?.answer !== view.drill?.answer || v.me?.grp !== view.me?.grp
    || v.team?.co !== view.team?.co);
  if (boundary) {
    const keepHelp = !genChanged && view.screen === 'drill' && v.screen === 'drill' && v.phase === view.phase;
    clearTransient(keepHelp);
  }
  lastSeq = { gen: v.gen, seq: v.seq };
  if (typeof v.now === 'number') clock.skew = v.now - Date.now();
  view = v;
  try { window.__dfView = v; } catch (e) { /* tests read it */ }
  if (v.screen === 'ended') {
    closeConnection();
    forgetClosedRoom();
    render();
    return;
  }
  clearTimeout(noRoomTimer);
  if (!demoName) logToasts(v);
  sentToast();
  ui.noRoom = false;
  ui.slow = false;
  if (L.groupMoveDone(ui.joining, v)) { joinAttempt = null; ui.joining = null; ui.changeGroup = false; }
  ui.voting = L.keepVoting(ui.voting, v);   // busy only for the ballot this phone just voted on
  if (genChanged || ui.drill.gen == null || ui.drill.gen !== v.gen) {
    loadDrill(v.gen);
  }
  if (view.drill && view.drill.picks && !S.drillDone(ui) && view.drill.sent) ui.drill.picks = JSON.parse(JSON.stringify(view.drill.picks));
  if (v.screen !== 'floor' && v.screen !== 'vote') ui.propose = null;
  else if (v.floor && (v.floor.canPropose === false || v.floor.pendingOut) && !demoName) ui.propose = null; // team is voting or its offer is out: back to the floor
  if (v.phase !== 'join' && v.phase !== 'deal') ui.changeGroup = false;
  if (ui.pickSheet && v.screen !== 'pick' && v.screen !== 'waitpick') ui.pickSheet = null;
  if (ui.checkSheet && (v.phase !== 'deal' || !v.intel || v.screen === 'vote' || v.screen === 'deal')) {
    ui.checkSheet = null; ui.checking = false;
  }
  const gone = L.pickSheetTaken(ui.pickSheet, v);
  if (gone && !ui.claiming) {
    ui.pickSheet = null;
    toast((gone.grp ? 'Group ' + gone.grp : 'Another group') + ' just took ' + coName(gone.co) + '. Pick another.', 'bad', 3200);
    buzz(HAP.meh);
  }
  rememberDeal(v);
  roleToasts();
  if (!demoName && room) store.setJSON('df-room', { code: room, at: Date.now() });
  if (boundary) render(); else schedule();
}

function onStatus(s) {
  if (s === status) return;
  status = s;
  statusSince = Date.now();
  if (s !== 'up') dealLive = false;   // a break: the reveal may hide a deal made meanwhile
  render();
  const mine = session;
  if (s !== 'up') setTimeout(() => { if (session === mine && status === s) render(); }, 1300);
}

// ---------- rendering ----------
// "Show my intel": bring the intel up when the team header and avatars push it below the dock (short phone, sideways).
function showIntel() {
  const sc = app.querySelector('.scroll');
  const it = sc && sc.querySelector('.intel');
  if (!it) return;
  const top = it.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
  const to = L.intelScroll(top, sc.scrollTop, sc.clientHeight);
  if (to != null) sc.scrollTop = to;
}
function cancelRender() {
  cancelAnimationFrame(renderFrame);
  clearTimeout(renderTimer);
  renderFrame = renderTimer = null;
}
function schedule() {
  if (renderFrame !== null || renderTimer !== null) return;
  const go = () => {
    cancelRender();
    if (pointerDown && Date.now() - lastPointer < 500) { renderTimer = setTimeout(go, 60); return; }
    render();
  };
  renderFrame = requestAnimationFrame(go);
  // Reconnected phones can receive state before the browser resumes animation frames.
  renderTimer = setTimeout(go, 100);
}
let lastPointer = 0;
let lastTap = null;     // {x, y, t} of the last finger-down
let tapLock = null;     // set by render() on every screen or sheet change (see logic.js)
let pressArmed = 0;     // on a screen that sends (TEAM UP kinds, drill final pick): presses count from this time
const onBack = (e) => !!(e.target && e.target.closest && e.target.closest('button.back'));
addEventListener('pointerdown', (e) => { pointerDown = true; lastPointer = Date.now(); lastTap = { x: e.clientX, y: e.clientY, t: lastPointer, back: onBack(e) }; }, true);
// A fast double tap gives two clicks. The second one must not press whatever the new screen put under the finger.
addEventListener('click', (e) => {
  // Directions and leaving an ended room do not make game moves and can be used immediately.
  if (e.target?.closest('.help-link, #phoneHelp button, .ended-join, .room-exit')) return;
  const ev = { trusted: e.isTrusted, detail: e.detail, x: e.clientX, y: e.clientY, back: onBack(e) };
  if (L.tapBlocked(tapLock, ev, Date.now()) || L.pressTooSoon(pressArmed, ev, lastTap && lastTap.t)) {
    e.preventDefault(); e.stopImmediatePropagation();
  }
}, true);
addEventListener('pointerup', () => { pointerDown = false; }, true);
addEventListener('pointercancel', () => { pointerDown = false; }, true);

function keyOf() {
  const v = view;
  if (!room && !demoName) return 'entry';
  if (demoName && ['entry', 'entry-typing'].includes(demoName)) return 'entry';
  if (demoName === 'connecting' || demoName === 'not-found' || demoName === 'slow') return 'connecting';
  if (!v) return 'connecting';
  if (v.screen === 'coldOpen' && v.coldOpen) return 'coldOpen:' + v.coldOpen.stage;
  if (ui.changeGroup && v.me && (v.phase === 'join' || v.phase === 'deal')) return 'group';
  switch (v.screen) {
    case 'group': return 'group';
    case 'pick': case 'waitpick': return v.screen;
    case 'team': return 'team';
    case 'floor': case 'vote': return ui.propose && ui.propose.step ? 'propose:' + ui.propose.step : 'floor';
    case 'deal': return 'deal';
    case 'eyes': return 'eyes';
    case 'result': return 'result:' + (v.result ? v.result.deal || v.result.kind : '');
    case 'drill':
      if (v.drill?.stage === 'intro') return 'drill:hold';
      if (v.drill?.answer) return 'drill:feedback';
      return v.drill && v.drill.sent && !ui.drill.edit ? 'drill:sent' : 'drill:' + ui.drill.step;
    case 'wrap': return 'wrap';
    case 'ended': return 'ended';
    default: return 'eyes';
  }
}

async function voteCold(round, choice) {
  if (view?.coldOpen?.stage !== 'vote' + round || view.coldOpen.choice) return;
  if (coldAttempt) {
    coldAttempt.latest = choice;
    return;
  }
  if (choice === acknowledgedColdChoice) return;
  const mine = coldAttempt = { latest: choice };
  for (;;) {
    const sentChoice = mine.latest;
    const result = await send({ t: 'coldOpenVote', round, choice: sentChoice });
    if (coldAttempt !== mine) return;
    if (result.ok) acknowledgedColdChoice = sentChoice;
    if (mine.latest !== sentChoice && mine.latest !== acknowledgedColdChoice) continue;
    coldAttempt = null;
    if (!result.ok && mine.latest === sentChoice) fail(result);
    return;
  }
}

function build(key, ctx) {
  switch (key.split(':')[0]) {
    case 'coldOpen': {
      const {scenario, stage, choice} = view.coldOpen;
      const c = cases[scenario];
      const round = stage === 'vote1' ? 1 : stage === 'vote2' ? 2 : 0;
      const cue = stage === 'hold' ? 'Stay here to choose your group when the game starts.' : stage === 'evidence' ? c.fact + ' Discuss what changes for your group.' : round ? 'Choose one or share your reason aloud.' : 'Voting closed. Discuss the results together.';
      return {main: h('section',{class:'phone-case'},h('h1',{},'Fictional case: ' + c.title),h('p',{},cue),
        round && choice ? h('p',{role:'status'},'Response recorded: ' + c.choices[choice]) : null,
        round && !choice ? Object.entries(c.choices).map(([key,label])=>h('button',{type:'button',onclick:()=>voteCold(round, key)},label)) : null)};
    }
    case 'entry': return S.entryScreen(ctx);
    case 'connecting': return S.connectingScreen(ctx);
    case 'group': return S.groupScreen(ctx);
    case 'pick': case 'waitpick': return S.pickScreen(ctx);
    case 'team': return S.teamScreen(ctx);
    case 'propose': case 'floor': return S.floorScreen(ctx);
    case 'deal': return S.dealScreen(ctx);
    case 'result': return S.resultScreen(ctx);
    case 'drill': return S.drillScreen(ctx);
    case 'wrap': return S.wrapScreen(ctx);
    case 'ended': return S.endedScreen(ctx);
    default: return S.eyesScreen(ctx);
  }
}

function enterHaptics(key) {
  if (key === 'deal') buzz(HAP.deal);
  else if (key === 'eyes') buzz(HAP.eyes);
  else if (key.startsWith('result') && view && view.result) {
    const r = view.result;
    if (r.kind === 'deal') buzz(r.blocked || r.outcome === 'failed' ? HAP.fail : (r.outcome === 'success' ? HAP.win : HAP.meh));
  } else if (key === 'drill:sent') buzz(HAP.tap);
}

let lastSig = '';
function bannerOn() {
  return demoStatus === 'reconnecting' || (!demoName && !!view && status !== 'up' && Date.now() - statusSince > 1200);
}

// Keep the single celebration outside the subtree rebuilt by transport and status updates.
let celebration = null;
let celebrated = '';
function updateCelebration() {
  const d = view?.drill;
  const matched = view?.phase === 'drill' && view.screen === 'drill' && d?.sent && d.answer && d.final === d.answer;
  const key = matched && phoneId && !demoName ? ['df-drill-match', room, view.gen, phoneId].join(':') : '';
  if (!key || document.hidden || phoneHelp.open) {
    if (!key) { celebration?.remove(); celebration = null; }
    return;
  }
  if (celebrated === key || store.get(key)) return;
  // The transport also retains the device in sessionStorage when localStorage is blocked.
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch { /* In-memory guard still covers this page. */ }
  celebrated = key;
  store.set(key, '1');
  celebration?.remove();
  const el = h('div', { class: 'drill-celebration', role: 'status' },
    h('div', {}, h('span', { 'aria-hidden': 'true' }, '✓'),
      h('strong', {}, 'You called it!'), h('p', {}, 'Your pick matched the announced deal.')));
  celebration = el;
  document.body.append(el);
  setTimeout(() => { el.remove(); if (celebration === el) celebration = null; }, 2100);
}
document.addEventListener('visibilitychange', updateCelebration);
phoneHelp.addEventListener('close', updateCelebration);

function render() {
  cancelRender();
  applyDemoUi();
  updateCelebration();
  const key = keyOf();
  const fresh = key !== baseKey;

  // Skip the rebuild when nothing a student can see has changed (keeps one-shot animations alive).
  const sig = JSON.stringify([key, view ? { ...view, now: 0, seq: 0 } : null, ui, bannerOn(), room]);
  const roleNow = needsRoleCard();
  if (!fresh && sig === lastSig && roleNow === !!app.querySelector('.role-reveal')) { tickTimers(); return; }
  lastSig = sig;

  const ctx = { view, ui, act, room, prevTicks, fresh, sheetFresh: false };
  const out = build(key, ctx);

  // sheets and overlays
  const sc = view && view.screen;
  let skey = null;
  if (view && view.vote && sc === 'vote') skey = 'vote:' + view.vote.id;
  else if (ui.pickSheet && (sc === 'pick' || sc === 'waitpick')) skey = 'pick:' + ui.pickSheet;
  else if (ui.checkSheet && view && view.intel && view.phase === 'deal') skey = 'check:' + ui.checkSheet;
  const sheetFresh = !!skey && skey !== sheetKey;
  ctx.sheetFresh = sheetFresh;
  let sheet = null;
  if (skey && skey.startsWith('vote:')) sheet = S.voteSheet(ctx);
  else if (skey && skey.startsWith('pick:')) sheet = S.pickSheet(ctx);
  else if (skey) sheet = S.checkSheet(ctx);
  if (sheetFresh && skey.startsWith('vote:')) buzz(view.vote.type === 'incoming' ? HAP.offer : HAP.popup);

  const roleWas = !!app.querySelector('.role-reveal');
  const role = roleNow ? S.roleOverlay({ ...ctx, roleFresh: !roleWas }) : null;
  if (fresh || sheetFresh || (!!skey !== !!sheetKey) || (!!role !== roleWas)) tapLock = L.makeTapLock(Date.now(), lastTap);
  if (fresh) pressArmed = L.armAt(key, Date.now());

  // scroll memory
  const oldScroll = app.querySelector('.scroll');
  const st = oldScroll && !fresh ? oldScroll.scrollTop : 0;

  const ended = key === 'ended';
  const banner = !ended && bannerOn() ? connectionBanner() : null;
  const help = !ended && canShowHelp(view) ? h('div', { class: 'help-bar' },
    h('button', { type: 'button', class: 'help-link', onclick: () => phoneHelp.showModal() }, 'How to play')) : null;
  const scroller = h('div', { class: 'scroll' }, out.main);
  const layer = sheet ? h('div', { class: 'layer' + (sheetFresh ? ' enter' : '') }, h('div', { class: 'scrim', onclick: () => (ui.pickSheet || ui.checkSheet ? act.closeSheet() : null) }), sheet) : null;
  app.className = (fresh ? 'fresh ' : '') + 'k-' + String(key).split(':')[0] + (sheet ? ' has-sheet' : '') + (out.dock ? ' has-dock' : '');
  while (app.firstChild) app.removeChild(app.firstChild);
  [banner, help, scroller, out.dock, layer, role].filter(Boolean).forEach((k) => app.appendChild(k));
  if (!fresh && st) scroller.scrollTop = st;
  if (role && !roleWas) buzz(HAP.pick);

  if (fresh) enterHaptics(key);
  baseKey = key;
  sheetKey = skey;
  // remember ticks to pop only new ones next time
  const nt = {};
  for (const bl of ballotsOf(view)) nt[bl.id] = { yes: bl.yes, no: bl.no };
  prevTicks = nt;
  tickTimers();
  syncHistory();
}

function canShowHelp(v) { return v && ['join', 'deal', 'drill'].includes(v.phase); }

// ---------- phone Back button ----------
// While a step inside the game can go back (propose steps, drill steps, an open sheet), keep one extra history
// entry on top. The phone's Back then steps back inside the game instead of leaving the page.
let histGuard = false;
let histIgnore = 0;
function syncHistory() {
  let want = false;
  try { want = !!L.backStep(ui, view); } catch (e) { want = false; }
  try {
    if (want && !histGuard) { history.pushState({ df: 1 }, ''); histGuard = true; }
    else if (!want && histGuard) { histGuard = false; histIgnore++; history.back(); }
  } catch (e) { /* ignore */ }
}
addEventListener('popstate', (e) => {
  if (histIgnore > 0) { histIgnore--; return; }
  if (e.state && e.state.df) { histGuard = true; syncHistory(); return; }   // Forward onto our entry
  histGuard = false;
  const b = L.backStep(ui, view);
  if (!b) return;
  if (b.type === 'stay') {   // a vote is open or the deal window is on: put our entry back and say why
    toast(b.text, 'bad', 2600);
    buzz(HAP.error);
    syncHistory();
    tapLock = L.makeTapLock(Date.now(), null);
    return;
  }
  if (b.type === 'closeSheet') act.closeSheet();
  else if (b.type === 'propose') { ui.propose = b.to; render(); }
  else if (b.type === 'stayGroup') act.cancelChangeGroup();
  else if (b.type === 'drill') { ui.drill.step = b.to; saveDrill(); render(); }
  buzz(HAP.tap);
  tapLock = L.makeTapLock(Date.now(), null);
});
// A reload on our extra entry: make it a plain entry again.
try { if (history.state && history.state.df) history.replaceState(null, ''); } catch (e) { /* ignore */ }

function ballotsOf(v) {
  if (!v) return [];
  const out = [];
  if (v.vote) out.push(v.vote);
  if (v.floor) {
    if (v.floor.proposal) out.push(v.floor.proposal);
    (v.floor.incoming || []).forEach((b) => out.push(b));
  }
  return out;
}

function connectionBanner() {
  return h('div', { class: 'conn-banner', role: 'status' }, h('div', { class: 'spinner xs' }), h('span', {}, 'Reconnecting... you’re still in the game.'));
}

// ---------- timers ----------
function tickTimers() {
  const now = serverNow();
  document.querySelectorAll('.timer').forEach((el) => {
    const paused = el.dataset.paused === '1';
    let left;
    if (paused) left = Number(el.dataset.left);
    else left = Number(el.dataset.end) - now;
    if (!Number.isFinite(left)) { el.textContent = ''; return; }
    el.textContent = (paused ? '⏸ ' : '') + fmtTime(left);
    el.classList.toggle('hot', !paused && left <= 30000 && left > 0);
    el.classList.toggle('done', !paused && left <= 0);
  });
  document.querySelectorAll('.vbar').forEach((el) => {
    const exp = Number(el.dataset.exp);
    if (!Number.isFinite(exp) || !exp) return;
    const f = Math.max(0, Math.min(1, (exp - now) / 15000));
    el.firstChild.style.transform = 'scaleX(' + f.toFixed(3) + ')';
    el.classList.toggle('low', f < 0.34);
  });
}
setInterval(tickTimers, 250);

// ---------- demo ----------
function applyDemoUi() {
  if (!demoName || !view) return;
  const d = view.demoUi;
  if (d && !ui._demoApplied) {
    if (d.step && ['company', 'kind', 'ally'].includes(d.step)) ui.propose = { step: d.step, to: d.to || null, kind: d.kind || null };
    if (d.step && ['acquire', 'merge', 'ally', 'final'].includes(d.step)) { ui.drill.step = d.step; ui.drill.picks = JSON.parse(JSON.stringify(d.picks || {})); }
    if (d.status) demoStatus = d.status;
  }
  ui._demoApplied = true;
}

async function startDemo() {
  const eng = await import('../shared/engine.js');
  const views = eng.demoPhoneViews(SHARED_DATA);
  let name = demoName;
  const base = (n) => JSON.parse(JSON.stringify(views[n]));
  ui.roleSeenDemo = true;
  switch (name) {
    case 'entry': ui.code = ''; room = ''; break;
    case 'entry-typing': ui.code = 'NK'; ui.lastRoom = 'KXQZ'; room = ''; break;
    case 'connecting': room = 'KXQZ'; break;
    case 'not-found': room = 'KXQZ'; ui.noRoom = true; break;
    case 'slow': room = 'KXQZ'; ui.slow = true; break;
    case 'role-reveal': view = base('team-joined'); ui.roleSeenDemo = false; break;
    case 'role-reveal-multi': view = base('intel-merged'); ui.roleSeenDemo = false; break;
    case 'pick-sheet': view = base('pick'); ui.pickSheet = 'nike'; break;
    case 'check-sheet': view = base('intel-dd'); ui.checkSheet = 'skims'; ui.tab = 'dd'; break;
    case 'dd-locked': view = base('intel-dd'); view.phase = 'join'; view.screen = 'team'; view.floor = null; ui.tab = 'dd'; break;   // before the window: checks locked
    case 'drill-intro': view = base('drill-acquire'); view.demoUi = null; ui.drill = { step: 'intro', picks: {}, edit: false, gen: 1 }; break;
    case 'drill-locked': view = base('drill-acquire'); view.demoUi = null; ui.drill = { step: 'final', picks: { acquire: { pro: 0, con: 1 } }, edit: false, gen: 1 }; break;
    default:
      if (!views[name]) { name = 'group'; }
      view = base(name);
      if (name.startsWith('intel-dd')) ui.tab = 'dd';
  }
  if (view) {
    if (view.demoUi && view.demoUi.picks) { /* applied in render */ }
    clock.skew = (view.now || Date.now()) - Date.now();
    ui.drill.gen = view.gen;
  }
  if (name === 'intel-cfo' || name === 'floor' ) ui.tab = null;
  render();
}

// ---------- boot ----------
// "Can't find that room" only when the server says the room does not exist (logic.js joinState). A slow or
// blocked network keeps the spinner and, after 10 s, adds "Slow connection. Still joining..." and asks again.
let noRoomTimer = null;
function scheduleNoRoom() {
  clearTimeout(noRoomTimer);
  const mine = session;
  noRoomTimer = setTimeout(() => {
    if (view || !room || session !== mine || demoName || ui.noRoom) return;
    ui.slow = L.joinState({ hasView: false, elapsed: L.SLOW_JOIN_MS }) === 'slow';
    render();
    checkRoom(room, mine);
  }, L.SLOW_JOIN_MS);
}
function checkRoom(myRoom, mine) {
  if (!client || typeof client.roomExists !== 'function') return;
  // strictRoomFetch: only the room's own 404 "No such room." counts as gone; a 500 or a proxy page is "could not tell".
  client.roomExists(myRoom, { fetch: L.strictRoomFetch(globalThis.fetch.bind(globalThis)) }).then((ok) => {
    if (L.joinState({ hasView: !!view, exists: ok }) === 'notfound' && session === mine && !view) { ui.noRoom = true; render(); }
  }).catch(() => {});
}

async function boot() {
  const saved = store.getJSON('df-room', null);
  if (!demoName && saved && saved.code && Date.now() - saved.at < 8 * 3600 * 1000) ui.lastRoom = saved.code;
  if (demoName) { await Promise.race([loadManifest(), new Promise((r) => setTimeout(r, 2500))]); await startDemo(); return; }
  loadManifest();
  resetRoom();
  const mine = session;
  if (!room) { render(); return; }
  render();
  scheduleNoRoom();
  try {
    client = await import(mockMode ? './localroom.js' : '../shared/client.js');
  } catch (e) {
    if (session === mine) { ui.slow = true; render(); }
    return;   // the page could not load its code: a network problem, not a wrong code
  }
  if (session !== mine) return;
  let dev;
  try { dev = client.getDeviceId(); } catch (e) { dev = 'p-' + Math.random().toString(36).slice(2, 10); }
  phoneId = dev;
  const opts = {
    room, dev,
    onState: (v) => { if (session === mine) onView(v); },
    onStatus: (s) => { if (session === mine) onStatus(s); },
    onGone: () => {
      if (session !== mine) return;
      resetRoom();
      ui.noRoom = true;
      render();
    },
  };
  // a socket that hangs (school proxy) gives up after a few seconds, so the long-poll fallback starts sooner
  if (!mockMode) opts.WebSocket = typeof WebSocket === 'function' ? L.quickSocket(WebSocket) : null;
  conn = client.connect(opts);
  checkRoom(room, mine);
  try { window.__conn = conn; } catch (e) { /* ignore */ }
}

function applyBg() {
  const u = artUrl('bg.phone');
  if (u) document.documentElement.style.setProperty('--bg-img', 'url("' + u + '")');
}
onManifest(() => { applyBg(); lastSig = ''; schedule(); });
boot();
