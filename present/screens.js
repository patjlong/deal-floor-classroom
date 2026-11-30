// The nine projector steps. Each screen = { mount(), update(), onEvent(ev), tick() }. Content comes only from shared/data.js
// (company facts) and the engine's presenterView (game state). Nothing is invented here.
import {
  S, $, $$, esc, gsap, safe, sceneLater, COMPANIES, TAGS, TERMS, KINDS, SOLO_FACTS, MIRRORS, DRILL, ROLES, CONFIG, SOURCES_NOTE, byId, nameOf,
  kindShort, kindLabel, kindColor, kindGroup, KCOL, fmtSigned, fmtTime, timeLeftMs, joinUrl, shortUrl, revealOrder, ROLE_ORDER,
  AVATARS, AV_HUE, groupLabel, rankingRows, teamCompany, seekT, clamp, hostHtml, E, DATA,
} from './common.js';
import { coArt, logoArt, kindArt, roleArt, riskArt, mirrorArt, stampArt, markArt, KIND_EMOJI, sweepImages, spinCan } from './art.js';
import { sound } from './sound.js';
import * as FX from './fx.js';
import { dealBlocked, kindSub, fitSize, wrapNums, revealReady, revealMath, priceCard, knownText, dodgedText, dodgeAlts } from './logic.js';

const screen = () => $('#screen');
let tl = null;
let prevSig = {};

/* ---------------- animation helpers ---------------- */
export function stopTl() {
  tl?.kill();
  tl = null;
}
export function newTl() {
  stopTl();
  const g = gsap();
  tl = g ? g.timeline() : null;
  return tl;
}
export function finishTl() {
  if (tl && tl.progress() < 1 && !tl.paused()) { tl.progress(1, false); return true; }
  if (tl && tl.progress() < 1 && seekT == null) { tl.progress(1, false); return true; }
  return false;
}
export const tlBusy = () => !!(tl && tl.progress() < 1 && !tl.paused());
export const tlProgress = () => (tl ? tl.progress() : 1);
// A screen reached by ← was already seen: show it finished at once, with no sounds or bursts from its build.
export function finishTlQuiet() {
  if (tl && tl.progress() < 1 && seekT == null) tl.progress(1, true);
}
function seekIfNeeded(t) {
  if (t && seekT != null) { t.pause(); t.seek(seekT, false); }
}
function rv(t, sel, at, o = {}) {
  if (!t) return;
  const els = typeof sel === 'string' ? $$(sel, screen()) : sel;
  if (!els.length) return;
  t.fromTo(els, { opacity: 0, y: o.y == null ? 40 : o.y, x: o.x || 0, scale: o.scale == null ? 1 : o.scale }, {
    opacity: 1, y: 0, x: 0, scale: 1, duration: o.d || 0.7, ease: o.ease || 'power3.out', stagger: o.s == null ? 0.12 : o.s,
  }, at);
}
function sfxAt(t, at, name) { if (t) t.call(() => sound.sfx(name), null, at); }
function countTo(el, val, t, at, dur, fmt = fmtSigned) {
  if (!el) return;
  // A Back revisit seeks silently, so its counter callbacks will never run.
  if (!t || (S.mountDone && seekT == null)) { el.textContent = fmt(val); return; }
  const o = { v: 0 };
  el.textContent = fmt(0);
  t.to(o, { v: val, duration: dur, ease: 'power2.out', onUpdate: () => { el.textContent = fmt(Math.round(o.v)); }, onComplete: () => { el.textContent = fmt(val); } }, at);
}
function setHtml(el, html) {
  if (!el) return false;
  if (el.dataset.sig === html) return false;
  el.dataset.sig = html;
  el.innerHTML = html;
  return true;
}
export function drawQR(sel, text, size) {
  const el = $(sel);
  if (!el) return;
  el.innerHTML = '';
  try {
    if (!window.QRCode) throw new Error('no qr');
    new window.QRCode(el, { text, width: size, height: size, colorDark: '#0B0A1F', colorLight: '#ffffff', correctLevel: window.QRCode.CorrectLevel.M });
  } catch (e) {
    el.innerHTML = `<div class="qrfail"><b>Type this</b><span>${esc(shortUrl(text))}</span></div>`;
  }
}
// The join QR only once the room exists: before that it would send phones to a page with no room code. Same size
// box, so nothing moves when the real QR replaces it.
export function drawJoinQR(sel, size) {
  if (S.room) return drawQR(sel, joinUrl(), size);
  const el = $(sel);
  if (el) el.innerHTML = '<div class="qrwait"><i></i><b>Making your room...</b></div>';
}
const V = () => S.view || { teams: [], companies: [], deals: [], ballots: [], offers: [], events: [], counts: {}, summary: {}, drill: {}, timer: {} };
const kindPill = (k, cls = '') => `<span class="kpill ${cls}" style="--kc:${kindColor(k)}">${esc(kindShort(k))}</span>`;
// the reveal's big pill: TEAM UP plus the kind of team-up underneath (from KINDS labels)
const kindPillBig = (k) => {
  const sub = kindSub(KINDS, k);
  return `<span class="kpill big${sub ? ' two' : ''}" style="--kc:${kindColor(k)}">${esc(kindShort(k))}${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
};
// the ranking's pill: BUY, MERGE, or the kind of team-up (blue = team up, as on the rules screen)
const kindPillRank = (k) => `<span class="kpill rk" style="--kc:${kindColor(k)}">${esc(kindSub(KINDS, k) || kindShort(k))}</span>`;
const brand = () => '<div class="brand"><span class="bmark">◆</span>THE DEAL FLOOR</div>';
// Late arrivals: the room code and join link, big, on the steps after the join screen (J shows the QR).
// The deal floor's chip is narrow (382 px): its link breaks at the dots (hostHtml) onto two lines, so a long
// workers.dev address stays big enough to read from the back row instead of shrinking to one clipped line.
const joinChip = (cls) => `<div class="joinchip ${cls}"><span class="jl">Join at</span> <span class="ju">${cls === 's3j' ? hostHtml() : esc(location.host) + '/play'}</span> <span class="jcode"><span class="jl">code</span> <b>${esc(S.room || '----')}</b></span></div>`;
function fitJoin() {
  $$('.joinchip').forEach((el) => {
    const u = $('.ju', el);
    if (!u) return;
    if (el.classList.contains('s3j')) {
      // biggest size (28 down to 20) where no piece is cut and the link takes at most two lines
      const w = el.clientWidth;
      u.style.fontSize = fitSize((sz) => {
        u.style.fontSize = sz + 'px';
        return u.scrollWidth <= w && u.getBoundingClientRect().height <= sz * 1.1 * 2 + 4 ? 0 : 1;
      }, 0, 28, 20) + 'px';
    } else {
      // the chip's content box (max-width 920 less its 2 px borders), less a few px so a shrunk link is never clipped
      const w = 1280 - 360 - 10;
      u.style.fontSize = fitSize((sz) => { u.style.fontSize = sz + 'px'; return el.scrollWidth; }, w, 30, 18) + 'px';
    }
  });
}

/* ================= STEP 0: join ================= */
const prevCount = {};
function s0Mount() {
  const g = Array.from({ length: CONFIG.maxGroup || 12 }, (_, i) => i + 1);
  screen().innerHTML = `<div class="s0">
    ${brand()}
    <div class="s0l">
      <div class="qrcard rv"><div id="qr"></div></div>
      <div class="roomrow rv"><span class="rlab">ROOM CODE</span><span class="rcode" id="rcode">${esc(S.room || '----')}</span></div>
      <div class="joinurl rv" id="joinurl"${S.room ? '' : ' style="visibility:hidden"'}>${hostHtml()}</div>
      <button class="chipbtn rv" id="practiceBtn" type="button"></button>
      <div class="s0mark rv" id="s0mark" hidden>${markArt()}</div>
    </div>
    <div class="s0r">
      <div class="s0h rv"><div><h1>Scan. Pick your group.</h1><div class="s0tip">Wi-Fi or cell data both work. No signal? Share a teammate's phone.</div></div><div class="cnt" id="s0cnt"></div></div>
      <div class="gtiles">${g.map((n) => `<div class="gt rv empty" data-g="${n}"><div class="gn">GROUP ${n}</div><div class="gco"></div><div class="gav"></div></div>`).join('')}</div>
    </div></div>`;
  drawJoinQR('#qr', 300);
  Object.keys(prevCount).forEach((k) => delete prevCount[k]);
  const t = newTl();
  rv(t, '.s0l .rv', 0, { y: 30, s: 0.12, d: 0.7 });
  rv(t, '.s0h', 0.2, { y: 20 });
  rv(t, '.gt', 0.35, { y: 30, s: 0.045, d: 0.5 });
  seekIfNeeded(t);
  const b = $('#practiceBtn');
  if (b) b.addEventListener('click', () => S.actions && S.actions.bots && S.actions.bots());
  s0Update(true);
}
function s0Update(first) {
  const v = V();
  const n = v.counts || {};
  const cnt = $('#s0cnt');
  setHtml(cnt, `<b>${n.players || 0}</b> ${n.players === 1 ? 'player' : 'players'}`);
  const pb = $('#practiceBtn');
  if (pb) {
    const on = !!(v.bots && v.bots.on);
    pb.textContent = on ? (v.bots.rehearsal ? 'BOT TEAMS (D stops)' : 'PRACTICE ON (D stops)') : 'Practice with bots (D)';
    pb.classList.toggle('on', on);
    // no practice offer on a lobby students read (a class start, or F5 back into one): START's Practice button and D
    // add bots; the button only shows while bots are on, as the way to stop them
    pb.hidden = !on;
  }
  // the show's title mark (the START screen's emblem, which the shortcut skips) fills the spot the practice offer leaves
  const mk = $('#s0mark');
  if (mk) {
    mk.hidden = !pb || !pb.hidden;
    if (!mk.hidden) setHtml(mk, markArt());
    // a link long enough to take two lines leaves no room above the corner keys (1280x720 design space)
    const col = mk.parentElement;
    if (!mk.hidden && col && col.offsetTop + mk.offsetTop + mk.offsetHeight > 690) mk.hidden = true;
  }
  const rc = $('#rcode');
  if (rc && rc.textContent !== (S.room || '----')) { rc.textContent = S.room || '----'; drawJoinQR('#qr', 300); }
  const ju = $('#joinurl');
  if (ju) ju.style.visibility = S.room ? '' : 'hidden';
  const g = gsap();
  $$('.gt').forEach((el) => {
    const grp = +el.dataset.g;
    const t = (v.teams || []).find((x) => x.grp === grp);
    el.classList.toggle('empty', !t);
    el.classList.toggle('has', !!t && !!t.co);
    el.style.setProperty('--c', t && t.co && byId[t.co] ? byId[t.co].color : '#8B5CF6');
    setHtml($('.gco', el), t ? (t.co ? logoArt(t.co) : '<span class="picking">Picking...</span>') : '<span class="openl">Open</span>');
    const ms = t ? t.members : [];
    // five fit in a tile: up to five faces, or four and a +N chip
    const show = ms.length > 5 ? ms.slice(0, 4) : ms;
    const html = show.map((m, i) => `<span class="av${m.connected ? '' : ' off'}" style="--h:${AV_HUE[m.av % 12]}"><i>${AVATARS[m.av % 12]}</i><span class="rb">${roleArt(m.role)}</span></span>`).join('') + (ms.length > show.length ? `<span class="av more">+${ms.length - show.length}</span>` : '');
    const changed = setHtml($('.gav', el), html);
    const before = prevCount[grp];
    prevCount[grp] = ms.length;
    if (changed && !first && g && before !== undefined && ms.length > before) {
      const avs = $$('.gav .av', el).slice(before, 5);
      g.fromTo(avs, { scale: 0, rotation: -50 }, { scale: 1, rotation: 0, duration: 0.55, ease: 'back.out(2.6)', stagger: 0.08 });
      g.fromTo(el, { scale: 1 }, { keyframes: { scale: [1, 1.07, 1] }, duration: 0.4 });
    }
  });
  sweepImages(screen());
}
function s0Event(ev) {
  const g = gsap();
  if (ev.type === 'join') sound.sfx('join');
  if (ev.type === 'claim') {
    sound.sfx('claim');
    const el = $(`.gt[data-g="${ev.grp}"]`);
    if (el && g) {
      const r = el.getBoundingClientRect();
      const st = $('#stage').getBoundingClientRect();
      const sc = st.width / 1280;
      FX.pulseAt((r.left - st.left + r.width / 2) / sc, (r.top - st.top + r.height / 2) / sc, '#F5C451');
    }
  }
}

/* ================= STEP 2: rules ================= */
function s2Mount() {
  const mins = Math.round(CONFIG.dealSeconds / 60);
  const ally = ['contract', 'stake', 'jv'].map((k) => `<div class="sub"><b>${esc(KINDS[k].label.replace('TEAM UP: ', ''))}</b><span>${esc(KINDS[k].line)}</span></div>`).join('');
  // the exam's word for a kind (the drill's column labels in data.js), when it differs from the game's word
  const exam = (k, game) => { const o = DRILL.options && DRILL.options[KINDS[k].group]; return o && o.label && o.label !== game ? ` <i class="exw">= ${esc(o.label)}</i>` : ''; };
  // each job is one of the M&A video's prep steps (ROLES[r].video): the class sees the five together
  const roles = ROLE_ORDER.map((r) => `<div class="jobrow rv"><span class="ri">${roleArt(r)}</span><div class="rtx"><b>${esc(ROLES[r].label)}</b><span>${esc(ROLES[r].video || ROLES[r].line)}</span></div></div>`).join('');
  screen().innerHTML = `<div class="s2">
    ${brand()}${joinChip('top')}
    <div class="s2cols">
      <div class="kinds">
        <h2 class="rv">${S.step === 1 ? 'Choose a deal structure' : 'Compare your options'}</h2>
        <div class="kcard rv" style="--kc:${KCOL.acquire}"><span class="ki">${kindArt('buy')}</span><div><b>BUY${exam('buy', 'BUY')}</b><span>${esc(KINDS.buy.line)}</span></div></div>
        <div class="kcard rv" style="--kc:${KCOL.merge}"><span class="ki">${kindArt('merge')}</span><div><b>MERGE${exam('merge', 'MERGE')}</b><span>${esc(KINDS.merge.line)}</span></div></div>
        <div class="kcard ally rv" style="--kc:${KCOL.ally}"><div class="allyhead"><b>TEAM UP${exam('contract', 'TEAM UP')}</b></div><div class="subs">${ally}</div></div>
      </div>
      <div class="roles">
        <h2 class="rv">${S.step === 1 ? 'Your team, 5 jobs' : 'Phone: Show My Intel'}</h2>
        ${roles}
      </div>
    </div>
    <div class="foot rv"><div><b>${mins} minutes. One deal per company.</b> No team? The Computer takes the first offer. Everyone: communicate effectively.</div></div></div>`;
  const t = newTl();
  rv(t, 'h2', 0, { y: 20, s: 0.2 });
  rv(t, '.kcard', 0.4, { s: 0.35, x: -60, y: 0 });
  rv(t, '.jobrow', 0.8, { s: 0.28, x: 60, y: 0 });
  rv(t, '.foot', 2.6, { y: 20 });
  seekIfNeeded(t);
  fitJoin();
  fitRoles();
  const mounted = screen().firstElementChild;
  document.fonts?.ready.then(() => { if (mounted.isConnected) fitRoles(); });
}
// each video step stays on one line ("seek legal and financial advice" is the longest)
function fitRoles() {
  $$('.jobrow .rtx span').forEach((sp) => {
    const w = sp.parentElement.clientWidth;
    if (w > 0) sp.style.fontSize = fitSize((sz) => { sp.style.fontSize = sz + 'px'; return sp.scrollWidth; }, w, 28, 20) + 'px';
  });
}

/* ================= STEP 3: the deal floor ================= */
const COLS = 7;
const TW = 164, TH = 212, GAPX = 14, GAPY = 14, FX0 = 24, FY0 = 122;
const idx = (co) => COMPANIES.findIndex((c) => c.id === co);
const tilePos = (co) => { const i = idx(co); return { left: FX0 + (i % COLS) * (TW + GAPX), top: FY0 + Math.floor(i / COLS) * (TH + GAPY) }; };
export const tileXY = (co) => { const p = tilePos(co); return { x: p.left + TW / 2, y: p.top + TH / 2 }; };
const tickerSeen = new Set();
const TK_ICON = { claim: '\u{1F3E2}', propose: '\u{1F5F3}️', voteResult: '\u{1F4CA}', offer: '✉️', accepted: '✅', declined: '❌', deal: '\u{1F91D}', blocked: '⚖️', expired: '⌛' };
const TK_TYPES = Object.keys(TK_ICON);

function s3Mount() {
  const tiles = COMPANIES.map((c) => {
    const p = tilePos(c.id);
    return `<div class="ft rv" data-co="${c.id}" style="left:${p.left}px;top:${p.top}px;width:${TW}px;height:${TH}px;--c:${c.color}">
      <div class="ft-ring"></div>
      <div class="ft-art">${coArt(c.id)}</div>
      <div class="ft-logo">${logoArt(c.id)}</div>
      <div class="ft-tag"></div></div>`;
  }).join('');
  screen().innerHTML = `<div class="s3">
    <div class="hdr3">
      ${joinChip('s3j')}
      <div class="timerbox"><div class="timer" id="timer">${fmtTime(timeLeftMs())}</div><div class="tlabel" id="tlabel">Make your deals</div><div class="tbar"><i id="tbar"></i></div></div>
      <div class="stats" id="stats"></div>
    </div>
    <svg id="lines" width="1280" height="720" viewBox="0 0 1280 720"></svg>
    <div class="floor" id="floor">${tiles}</div>
    <svg id="lines2" width="1280" height="720" viewBox="0 0 1280 720"></svg>
    <div class="ticker" id="ticker"></div>
    <div class="hotv" id="hotv"></div></div>`;
  tickerSeen.clear();
  prevSig = {};
  const t = newTl();
  rv(t, '.hdr3', 0, { y: -30, d: 0.6 });
  rv(t, '.ft', 0.15, { y: 40, s: 0.04, d: 0.55, scale: 0.9 });
  rv(t, '.ticker', 0.7, { y: 30 });
  seekIfNeeded(t);
  fitJoin();
  s3Update(true);
}
function s3Update(first) {
  if (!$('#floor')) return;
  const v = V();
  const teamByCo = {};
  (v.teams || []).forEach((t) => { if (t.co) teamByCo[t.co] = t; });
  const dealByCo = {};
  (v.deals || []).forEach((d) => { dealByCo[d.a] = d; dealByCo[d.b] = d; });
  const ballotByCo = {};
  (v.ballots || []).forEach((b) => { if (!ballotByCo[b.co] || b.type === 'propose') ballotByCo[b.co] = b; });
  const pend = new Set();
  (v.offers || []).forEach((o) => { pend.add(o.from); pend.add(o.to); });
  const g = gsap();
  $$('.ft').forEach((el) => {
    const co = el.dataset.co;
    const team = teamByCo[co];
    const d = dealByCo[co];
    const b = !d ? ballotByCo[co] : null;
    el.classList.toggle('mine', !!team);
    el.classList.toggle('dealt', !!d);
    el.classList.toggle('voting', !!b);
    el.classList.toggle('pend', !d && !b && pend.has(co));
    el.classList.toggle('house', !team && !d);
    el.style.setProperty('--dc', d ? kindColor(d.kind) : 'transparent');
    let h;
    // the kind (BUY, MERGE, or the kind of team-up in TEAM UP blue, as on the ranking) and the partner's logo
    if (d) h = `<span class="dk" style="--kc:${kindColor(d.kind)}">${esc(kindSub(KINDS, d.kind) || kindShort(d.kind))}</span><span class="dw"><span class="dplus">+</span>${logoArt(d.a === co ? d.b : d.a)}</span>`;
    else if (b) {
      const dots = Array.from({ length: Math.min(b.total, 10) }, (_, i) => `<i class="d ${i < b.yes ? 'y' : i < b.yes + b.no ? 'n' : ''}"></i>`).join('');
      h = `<span class="vt">VOTING</span><span class="dots">${dots}</span>`;
    } else h = `<span class="gtag">${esc(team ? groupLabel(team.grp) : 'Computer')}</span>`;
    const sigKey = b ? `${b.id}:${b.yes}:${b.no}` : '';
    const changed = setHtml($('.ft-tag', el), h);
    if (changed && b && !first && g && prevSig[co] !== sigKey) {
      const filled = $$('.d.y,.d.n', el);
      if (filled.length) g.fromTo(filled[filled.length - 1], { scale: 2.4 }, { scale: 1, duration: 0.5, ease: 'back.out(3)' });
    }
    prevSig[co] = sigKey;
  });
  drawLines(v, dealByCo);
  drawTicker(v, first);
  const st = $('#stats');
  setHtml(st, `<div><b>${(v.counts && v.counts.deals) || 0}</b><span>deals</span></div><div><b>${(v.counts && v.counts.teams) || 0}</b><span>groups</span></div>`);
  sweepImages(screen());
  s3Tick();
}
function curve(a, b, bend) {
  const A = tileXY(a), B = tileXY(b);
  const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
  const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
  const cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
  return { d: `M${A.x},${A.y} Q${cx},${cy} ${B.x},${B.y}`, mx: 0.25 * A.x + 0.5 * cx + 0.25 * B.x, my: 0.25 * A.y + 0.5 * cy + 0.25 * B.y };
}
function drawLines(v, dealByCo) {
  const svg = $('#lines');
  const top = $('#lines2');
  if (!svg) return;
  let h = '';
  let h2 = '';
  (v.ballots || []).forEach((b) => {
    if (b.from && b.to && b.from !== b.to) h += `<path class="ln-vote" d="${curve(b.from, b.to, 22).d}"/>`;
  });
  // a pending offer: a dashed line, and one badge on the TARGET tile's own art (never between tiles, where it would
  // cover a third company's logo or group tag). Two or more offers to one company show "2 OFFERS".
  const byTarget = {};
  (v.offers || []).forEach((o) => {
    if (!byId[o.from] || !byId[o.to] || dealByCo[o.from] || dealByCo[o.to]) return;
    const c = curve(o.from, o.to, 34);
    const col = kindColor(o.kind);
    // under the tiles (seen in the gaps), so it never runs across another company's logo or group tag
    h += `<path class="ln-pend" stroke="${col}" style="color:${col}" d="${c.d}"/>`;
    (byTarget[o.to] = byTarget[o.to] || []).push(o);
  });
  Object.keys(byTarget).forEach((to) => {
    const list = byTarget[to];
    const p = tilePos(to);
    const one = list.length === 1;
    const col = one ? kindColor(list[0].kind) : '#F5C451';
    const txt = one ? (kindSub(KINDS, list[0].kind) || kindShort(list[0].kind)) : list.length + ' OFFERS';
    h2 += `<g class="obadge" transform="translate(${p.left + TW / 2},${p.top + 30})"><rect x="-75" y="-21" width="150" height="42" rx="21" fill="#0B0A1F" stroke="${col}" stroke-width="3"/><text y="10" text-anchor="middle" fill="${col}" font-size="28" font-weight="900" font-family="Segoe UI, Helvetica Neue, Arial, sans-serif">${esc(txt)}</text></g>`;
  });
  (v.deals || []).forEach((d) => {
    const c = curve(d.a, d.b, 16);
    const col = kindColor(d.kind);
    h += `<path class="ln-deal-glow" stroke="${col}" d="${c.d}"/><path class="ln-deal" stroke="${col}" d="${c.d}"/>`;
  });
  setHtml(svg, h);
  if (setHtml(top, h2)) {
    // a long team-up name ("Joint venture") is squeezed to the badge width; the letters stay 28 px tall
    $$('.obadge text', top).forEach((t) => { try { if (t.getComputedTextLength() > 136) { t.setAttribute('textLength', '136'); t.setAttribute('lengthAdjust', 'spacingAndGlyphs'); } } catch (e) { /* ignore */ } });
  }
}
function drawTicker(v, first) {
  const evs = (v.events || []).filter((e) => TK_TYPES.includes(e.type)).slice(-3).reverse();
  const tk = $('#ticker');
  if (!tk) return;
  const ids = evs.map((e) => e.id).join(',');
  const html = evs.length
    ? evs.map((e, i) => `<div class="ev t-${e.type} r${i}" data-id="${e.id}"><span class="ei">${TK_ICON[e.type]}</span><span class="et">${esc(e.text || '')}</span></div>`).join('')
    : '<div class="ev r0 empty"><span class="ei">\u{1F4E1}</span><span class="et">Waiting for the first offer...</span></div>';
  if (tk.dataset.ids === ids && tk.dataset.sig) return;
  tk.dataset.ids = ids;
  tk.dataset.sig = '1';
  tk.innerHTML = html;
  const g = gsap();
  $$('.ev', tk).forEach((row) => {
    const id = row.dataset.id;
    if (id && !tickerSeen.has(id)) {
      tickerSeen.add(id);
      if (g && !first) g.fromTo(row, { x: -60, opacity: 0 }, { x: 0, opacity: 1, duration: 0.5, ease: 'power3.out' });
    }
  });
}
export function s3Tick() {
  const el = $('#timer');
  if (!el) return;
  const ms = timeLeftMs();
  const t = (S.view && S.view.timer) || {};
  const total = (t.seconds || CONFIG.dealSeconds) * 1000;
  const live = S.view && S.view.phase === 'deal';
  const time = fmtTime(ms);
  if (el.textContent !== time) el.textContent = time;
  const low = live && !t.paused && ms <= 30000;
  el.classList.toggle('low', !!low);
  el.classList.toggle('paused', !!t.paused);
  const hot = $('#hotv');
  if (hot) hot.classList.toggle('on', !!low);
  // every group with phones has its deal: nothing more can happen, so the presenter may reveal now (→ once)
  // (not in the window's first two minutes, and not while practice bots play: see revealReady)
  const practice = !!(S.view && S.view.bots && S.view.bots.on) && S.demo === null;
  const done = live && !t.paused && revealReady(S.view, ms, practice);
  const l = $('#tlabel');
  const label = t.paused ? 'PAUSED' : !live ? (S.view && S.view.phase === 'join' ? 'Window opens soon' : 'Time is up') : done ? 'Every group has a deal' : low ? 'Last 30 seconds!' : 'Make your deals';
  if (l && l.textContent !== label) l.textContent = label;
  if (l) l.classList.toggle('done', !!done);
  const bar = $('#tbar');
  if (bar) { bar.style.width = clamp((ms / total) * 100, 0, 100) + '%'; bar.classList.toggle('low', !!low); }
}
function centerOf(co) { return tileXY(co); }
// Where a deal's burst plays: between the two tiles only when they touch (side by side or diagonal); otherwise on the
// target tile, so the effect never lands on a third company.
export function dealAnchor(a, b) {
  const ia = idx(a), ib = idx(b);
  const near = Math.abs((ia % COLS) - (ib % COLS)) <= 1 && Math.abs(Math.floor(ia / COLS) - Math.floor(ib / COLS)) <= 1;
  const A = tileXY(a), B = tileXY(b);
  return near ? { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2, near } : { x: B.x, y: B.y, near };
}
function tileFlash(co, cls, ms) {
  const el = $(`.ft[data-co="${co}"]`);
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  sceneLater(() => el.classList.remove(cls), ms);
}
function spinTile(co) { const el = $(`.ft[data-co="${co}"] .ft-art`); if (el) spinCan(el, co); }
function s3Event(ev) {
  const g = gsap();
  switch (ev.type) {
    case 'claim': sound.sfx('claim'); { const p = centerOf(ev.co); FX.pulseAt(p.x, p.y, '#F5C451'); spinTile(ev.co); } break;
    case 'propose': { sound.sfx('propose'); const p = centerOf(ev.co); FX.pulseAt(p.x, p.y, '#8B5CF6'); } break;
    case 'vote': sound.sfx(ev.yes ? 'voteYes' : 'voteNo'); break;
    case 'voteResult': sound.sfx(ev.passed ? 'accept' : 'decline'); break;
    case 'offer': {
      sound.sfx('offer');
      if (byId[ev.from] && byId[ev.to]) FX.flyOrb(centerOf(ev.from), centerOf(ev.to), kindColor(ev.kind), 0.95);
      break;
    }
    case 'accepted': sound.sfx('accept'); break;
    case 'declined': sound.sfx('decline'); { const p = centerOf(ev.to); FX.pulseAt(p.x, p.y, '#FF4D5E'); } break;
    case 'expired': break;
    case 'deal': {
      // a deal the regulators block gets only the gavel (the 'blocked' event right after it), not a win burst
      if (dealBlocked(S.view, ev.a, ev.b)) break;
      if (!byId[ev.a] || !byId[ev.b]) break;
      const A = centerOf(ev.a), B = centerOf(ev.b);
      const { x, y, near } = dealAnchor(ev.a, ev.b);
      const ea = $(`.ft[data-co="${ev.a}"]`), eb = $(`.ft[data-co="${ev.b}"]`);
      const grp = kindGroup(ev.kind);
      if (grp === 'acquire') { sound.sfx('buy'); FX.coinShower(x, y); }
      else if (grp === 'merge') { sound.sfx('merge'); FX.mergeFuse({ el: ea, x: A.x, y: A.y }, { el: eb, x: B.x, y: B.y }, x, y); }
      else { sound.sfx('ally'); FX.handshake(x, y); }
      // far apart: the proposer's tile gets its own ring, so the class sees both sides of the deal
      if (!near && grp !== 'merge') FX.pulseAt(A.x, A.y, kindColor(ev.kind));
      spinTile(ev.a);
      spinTile(ev.b);
      break;
    }
    case 'blocked': {
      if (!byId[ev.a] || !byId[ev.b]) break;
      const A = centerOf(ev.a), B = centerOf(ev.b);
      const p = dealAnchor(ev.a, ev.b);
      sound.sfx('blocked');
      // the gavel on a real tile, a small BLOCKED tag on each of the two tiles, and both tiles pulse red
      FX.gavelSlam(p.x, p.y, $('#screen'), { tags: [A, B] });
      tileFlash(ev.a, 'hitred', 3200);
      tileFlash(ev.b, 'hitred', 3200);
      break;
    }
    default: break;
  }
  void g;
}

/* ================= STEP 4: the reveal ================= */
const OUT_TXT = { success: 'SUCCESS', meh: 'MEH', failed: 'FAILED', blocked: 'BLOCKED' };
const outcomeOf = (s) => (s.blocked ? 'blocked' : s.outcome || 'meh');
const REAL_CHOSE = { buy: 'They chose BUY.', merge: 'They chose MERGE.', contract: 'They chose a contract.', stake: 'They chose a stake.', jv: 'They chose a joint venture.' };
// a risk the other side's Due Diligence lead had checked: a gold line under it (knownText in logic.js)
function knownLine(r, d) { const t = knownText(r, d, E.KNOWN_DILIGENCE_LABEL); return t ? `<div class="rkn">${esc(t)}</div>` : ''; }
export function realHead(r, kind) {
  if (r.matched) return 'They did exactly this!';
  if (!r.kind) return 'They made no deal.';
  // the same kind, but the real buyer was the other company (BUY and stake have a direction)
  if (r.kind === kind) return 'Same deal, other way round.';
  return REAL_CHOSE[r.kind] || 'They chose ' + kindLabel(r.kind) + '.';
}
function s4Mount() {
  if (S.revealHold) {
    // the presenter ended the window: a beat while the server sends the final deal list
    // (a slow server: mainTick shows the wait line after HOLD_SLOW_MS; the hold lasts until the window has closed)
    screen().innerHTML = `<div class="s4hold">${brand()}<div class="hbig rv">TIME!</div><div class="hsub rv">Counting the deals...</div><div class="hwait" hidden>Waiting for the game server...</div></div>`;
    const t = newTl();
    rv(t, '.hbig', 0, { scale: 0.4, y: 0, ease: 'back.out(2)', d: 0.6 });
    rv(t, '.hsub', 0.4, { y: 20 });
    return;
  }
  const order = revealOrder();
  if (S.revealIdx >= order.length) return s4Rank(order);
  const d = order[S.revealIdx];
  const s = d.score;
  const out = outcomeOf(s);
  const A = byId[d.a] || { name: d.a }, B = byId[d.b] || { name: d.b };
  const maxFit = (CONFIG.fitPerMatch || 10) * 4 + (CONFIG.audienceBonus || 5);
  const pct = clamp(Math.round(((s.fit || 0) / maxFit) * 100), 4, 100);
  const side = (id, grp, cls) => `<div class="side ${cls} rv"><div class="sart">${coArt(id, true)}</div><div class="sinfo">${logoArt(id)}<span class="sgrp">${esc(groupLabel(grp, true))}</span></div></div>`;
  // "Nothing fit." only when neither a match nor the same audience added FIT (the phone's WHAT FIT does the same)
  const chips = (s.matches || []).map((m) => `<span class="chip rv">${esc(m)}</span>`).join('') || (s.audience ? '' : '<span class="chip none rv">Nothing fit.</span>');
  const aud = s.audience ? '<span class="chip aud rv">Same audience</span>' : '';
  // the sum on the card: FIT x (what this kind of deal keeps) = kept, then PRICE and each risk come off = DEAL SCORE
  const math = revealMath(s);
  const val = math.value;
  const nRisk = (s.risks || []).length;
  let risks = (s.risks || []).map((r, i) => `<div class="rcard rv"><div class="rcol"><div class="rart">${riskArt(r.term)}</div>${math.pens[i] ? `<div class="pen">−${esc(math.pens[i])}</div>` : ''}</div><div class="rtxt"><div class="rl">${esc(r.label || TERMS[r.term] || '')}</div><div class="rd">${r.co ? `<u>${esc(nameOf(r.co))}:</u> ` : ''}${esc(r.text || '')}</div>${knownLine(r, d)}</div></div>`).join('');
  // no risks but a negative score: only the price can do that, so say so instead of "A clean deal."
  // (red, with the CFO, when the price sank it; green only for a clean deal that did not lose value)
  const pc = priceCard(d.kind, TERMS, s.fit || 0);
  // a clean TEAM UP names the risk it dodged (what a BUY of the same pair takes): the trade-off of a looser tie
  const alt = !risks && val >= 0 ? safe(() => dodgeAlts(E, DATA, d.a, d.b), null) : null;
  const dodged = dodgedText(d.kind, s.risks, alt, TERMS);
  if (!risks) risks = val < 0
    ? `<div class="rcard cfo rv"><div class="rcol"><div class="rart">${roleArt('cfo')}</div></div><div class="rtxt"><div class="rl">${esc(pc.label)}</div><div class="rd">${esc(pc.text)}</div></div></div>`
    : `<div class="rcard ok rv"><div class="rtxt"><div class="rl">No risks hit</div><div class="rd">${esc(dodged || 'A clean deal.')}</div></div></div>`;
  // real.note (engine, from data.js KINDS): a team that copied real life and got MEH hears it was a trade-off
  const note = s.real && s.real.note ? `<div class="rnote">${esc(s.real.note)}</div>` : '';
  const real = s.real ? `<div class="real rv${note ? ' has-note' : ''}"><span class="rtag">REAL LIFE</span><div><b>${esc(realHead(s.real, d.kind))}</b> ${esc(s.real.text || '')}${note}</div></div>` : '<div class="real none"></div>';
  // the price of this kind of deal (CONFIG.cost, the CFO's number): it comes off the score, so it sits in the sum row
  const cost = math.cost;
  const price = cost ? `<span class="price rv"><span class="pri">${roleArt('cfo')}</span><span class="pl">PRICE</span><b>${fmtSigned(-cost)}</b></span>` : '';
  const keep = math.mult != null ? `<span class="keep rv"><span class="kl">KEEPS</span><i>×${esc(math.mult)}</i><span class="eq">=</span><b id="keepnum">${fmtSigned(math.kept)}</b></span>` : '';
  screen().innerHTML = `<div class="s4 o-${out}${note ? ' with-note' : ''}">
    <div class="rtop rv"><span class="rcount">DEAL ${S.revealIdx + 1} OF ${order.length}</span></div>
    <div class="pair">${side(d.a, d.ga, 'A')}<div class="kmid rv"><span class="kimg">${kindArt(d.kind === 'buy' ? 'buy' : d.kind === 'merge' ? 'merge' : d.kind)}</span>${kindPillBig(d.kind)}</div>${side(d.b, d.gb, 'B')}</div>
    <div class="rmid">
      <div class="rl2">
        <div class="fit rv"><span class="fl">FIT</span><div class="fitbar"><i id="fitfill" style="width:${gsap() ? 0 : pct}%"></i></div><b class="fitnum" id="fitnum">${fmtSigned(s.fit || 0)}</b>${keep}${price}</div>
        <div class="chips">${chips}${aud}</div>
        <div class="risks n${nRisk || 1}">${risks}</div>
      </div>
      <div class="rr">
        <div class="vlabel rv">DEAL SCORE</div>
        <div class="vnum rv ${out}" id="vnum">${fmtSigned(val)}</div>
        <div class="stampbox" id="stampbox">${stampArt(out, OUT_TXT[out])}</div>
      </div>
    </div>
    ${real}</div>`;
  fitRisks();
  fitStamp();
  const t = newTl();
  // no GSAP (CDN blocked): show the card at once and still tell the phones it is revealed
  if (!t) { sweepImages(screen()); if (S.actions && S.actions.reveal) S.actions.reveal(d.id); return; }
  rv(t, '.rtop', 0, { y: -10, d: 0.4 });
  rv(t, '.side.A', 0.1, { x: -80, y: 0, d: 0.8 });
  rv(t, '.side.B', 0.1, { x: 80, y: 0, d: 0.8 });
  rv(t, '.kmid', 0.5, { scale: 0.3, y: 0, ease: 'back.out(2.2)', d: 0.6 });
  sfxAt(t, 0.15, 'whoosh');
  sfxAt(t, 0.9, 'drumroll');
  rv(t, '.fit', 1.0, { y: 20 });
  t.to('#fitfill', { width: pct + '%', duration: 1.2, ease: 'power2.out' }, 1.2);
  countTo($('#fitnum'), s.fit || 0, t, 1.2, 1.2);
  if (keep) { rv(t, '.keep', 2.4, { scale: 0.6, y: 0, ease: 'back.out(2)', d: 0.45 }); sfxAt(t, 2.4, 'flip'); countTo($('#keepnum'), math.kept, t, 2.5, 0.6); }
  if (price) { rv(t, '.price', 3.0, { scale: 0.6, y: 0, ease: 'back.out(2)', d: 0.45 }); sfxAt(t, 3.0, 'flip'); }
  rv(t, '.chip', 1.6, { y: 14, s: 0.18, d: 0.45, scale: 0.7 });
  const cards = $$('.rcard');
  const base = 3.8;
  cards.forEach((el, i) => {
    t.fromTo(el, { opacity: 0, rotationY: -100, scale: 0.85, transformPerspective: 900 }, { opacity: 1, rotationY: 0, scale: 1, duration: 0.7, ease: 'back.out(1.4)' }, base + i * 1.5);
    sfxAt(t, base + i * 1.5, 'flip');
    if (t) t.call(() => { const r = el.getBoundingClientRect(); const st = $('#stage').getBoundingClientRect(); const k = st.width / 1280; FX.playMotion('motion.cardflip', (r.left - st.left + r.width / 2) / k, (r.top - st.top + r.height / 2) / k, 640, 360); }, null, base + i * 1.5);
    if ($('.pen', el)) t.fromTo($('.pen', el), { scale: 3, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: 'power4.in' }, base + i * 1.5 + 0.55);
  });
  const vEnd = base + cards.length * 1.5 + 0.3;
  rv(t, '.vlabel', vEnd, { y: 10, d: 0.4 });
  t.fromTo('#vnum', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.3, ease: 'back.out(2)' }, vEnd);
  countTo($('#vnum'), val, t, vEnd, 1.3);
  const sAt = vEnd + 1.5;
  t.fromTo('#stampbox', { opacity: 0, scale: 3.4, rotation: -22 }, { opacity: 1, scale: 1, rotation: -7, duration: 0.42, ease: 'power4.in' }, sAt);
  t.call(() => {
    sound.sfx('stamp');
    { const sb = $('#stampbox'); if (sb) { const r = sb.getBoundingClientRect(); const st = $('#stage').getBoundingClientRect(); const k = st.width / 1280; FX.playMotion('motion.stamp', (r.left - st.left + r.width / 2) / k, (r.top - st.top + r.height / 2) / k, 720, 405); } }
    FX.shake($('#screen'), out === 'blocked' ? 14 : 9, 0.5);
    if (out === 'success') { sound.sfx('success'); FX.confetti(80); sound.sfx('crowd'); }
    else if (out === 'meh') sound.sfx('meh');
    else { sound.sfx('fail'); if (out === 'blocked') sound.sfx('blocked'); FX.flash('#FF1F3D', 0.3, 0.6); }
    if (S.actions && S.actions.reveal) S.actions.reveal(d.id);
  }, null, sAt + 0.4);
  if (s.real) rv(t, '.real', sAt + 1.2, { y: 40, d: 0.7 });
  seekIfNeeded(t);
  // a second presenter page following the driving one: its stamp has just played there, so start here at the stamp
  if (S.revealFollow && seekT == null) t.seek(sAt, true);
  sweepImages(screen());
}
// The stamp's word fits inside the frame drawn in the stamp art (a 768x512 frame whose inner box is about 80% of its
// width): SUCCESS and BLOCKED get a smaller size than MEH.
function fitStamp() {
  const box = $('#stampbox');
  const b = box && $('.art.stamp b', box);
  if (!b) return;
  const st = $('.art.stamp', box);
  const h = (st && st.offsetHeight) || 190;
  const frameW = Math.min(box.clientWidth || 324, h * 768 / 512);
  b.style.fontSize = fitSize((sz) => { b.style.fontSize = sz + 'px'; return b.offsetWidth; }, Math.round(frameW * 0.78), 60, 30) + 'px';
}
// Risk text never runs out of its card. A card whose words do not fit steps down: smaller headings first, then
// tighter lines (never below 28 px body text), and only then the card art gives way to the words.
const RISK_STEPS = ['fs1', 'fs2', 'noart'];
function fitRisks() {
  const box = $('.s4 .risks');
  if (!box) return;
  // the words must sit inside the card's border (a few px of air), top and bottom
  const over = () => $$('.rcard', box).some((c) => {
    const tx = $('.rtxt', c);
    if (!tx) return false;
    const cr = c.getBoundingClientRect();
    const tr = tx.getBoundingClientRect();
    const k = stageScale();
    return tr.top < cr.top + 5 * k || tr.bottom > cr.bottom - 5 * k || tx.scrollWidth > tx.clientWidth + 2;
  });
  for (const cls of RISK_STEPS) {
    if (!over()) return;
    box.classList.add(cls);
  }
}
function s4Rank(order) {
  const v = V();
  // the ranking shows every deal, so every phone may see its result now (a skipped stamp never sent it)
  if (S.actions && S.actions.reveal) order.forEach((d) => { if (!d.revealed) S.actions.reveal(d.id); });
  // tells a second presenter page that this one is on the ranking now
  if (S.actions && S.actions.rankShown && !S.revealFollow) S.actions.rankShown();
  drawRanking(order);
}
function drawRanking(order) {
  if (rankingRows().length) {
    if (tl) tl.kill();
    tl = null;
    screen().innerHTML = `<div class="s4r team-rank">
      ${brand()}
      <h2 id="teamRankTitle">Team ranking</h2>
      <div class="team-gauge"></div>
      <p class="team-rank-note">Early closes: 1st +3 · 2nd +2 · 3rd +1. A try starts with a proposal.</p>
      <p class="team-activity-note" hidden>Older activity may be missing. Counts show recorded activity.</p>
      <div class="team-rank-scroll" id="teamRankScroll" role="region" aria-labelledby="teamRankTitle" tabindex="0">
        <table aria-labelledby="teamRankTitle">
          <colgroup><col class="trl-rank"><col class="trl-team"><col class="trl-deal"><col class="trl-score"><col class="trl-speed"><col class="trl-score"><col class="trl-score"><col class="trl-activity" span="3"><col></colgroup>
          <thead><tr><th scope="col">Rank</th><th scope="col">Team</th><th scope="col">Deal result</th><th scope="col">Base</th><th scope="col">Early close</th><th scope="col">Floor<br>points</th><th scope="col">Total</th><th scope="col">Proposals<br>started</th><th scope="col">Offers<br>sent</th><th scope="col">Deals<br>closed</th><th scope="col">Discussion cue</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </div>`;
    updateTeamRanking();
    return;
  }
  const sc = order.slice().sort((a, b) => (b.score.value - a.score.value));
  const sum = V().summary || {};
  const fr = sum.total ? Math.round((sum.failureRate || 0) * 100) : null;
  const bench = Math.round(((sum.benchmark != null ? sum.benchmark : CONFIG.benchmarkFail) || 0.7) * 100);
  const dense = sc.length > 8;
  const rows = sc.map((d, i) => {
    const o = outcomeOf(d.score);
    return `<li class="rv" style="--kc:${kindColor(d.kind)}"><span class="n">${i + 1}</span><span class="nm" title="${esc(nameOf(d.a))} + ${esc(nameOf(d.b))}">${logoArt(d.a)}<span class="rplus">+</span>${logoArt(d.b)}</span>${kindPillRank(d.kind)}<span class="vv ${o}">${fmtSigned(d.score.value || 0)}</span><span class="oc ${o}">${esc(OUT_TXT[o])}</span></li>`;
  }).join('');
  const solo = (sum.solo || []);
  const factIds = solo.filter((id) => SOLO_FACTS[id]).slice(0, 1);
  const soloHtml = solo.length && sc.length ? `<div class="solo rv">No deal: ${esc(solo.slice(0, 5).map(nameOf).join(', '))}${solo.length > 5 ? ' +' + (solo.length - 5) + ' more' : ''}.${factIds.map((id) => ' ' + esc(SOLO_FACTS[id])).join('')}</div>` : '';
  screen().innerHTML = `<div class="s4r ${dense ? 'dense' : ''}">
    ${brand()}
    <h2 class="rv">${sc.length ? 'Best deals first' : 'No deals this round'}</h2>
    ${sc.length ? `<div class="snote rv">${esc(SOURCES_NOTE)}</div>` : ''}
    <div class="rrow">
      <ol class="rank">${rows}</ol>
      <div class="gcol"><div class="gauge rv">${fr == null ? '<div class="gl">No deals made.</div>' : `<div class="gl">Your room</div><div class="gnum" id="gnum">0%</div><div class="gl">of deals failed</div>
        <div class="gbar"><i id="gfill"></i><u style="left:${bench}%"></u></div><div class="gref">Benchmark: ${bench}%</div>`}</div></div>
    </div>${soloHtml}</div>`;
  sweepImages(screen());
  const t = newTl();
  if (!t) { if (fr != null) { $('#gnum').textContent = fr + '%'; $('#gfill').style.width = fr + '%'; } return; }
  rv(t, 'h2', 0, { y: 20 });
  rv(t, '.rank li', 0.3, { y: 24, s: 0.22, d: 0.5 });
  sfxAt(t, 0.3, 'whoosh');
  const after = 0.3 + sc.length * 0.22 + 0.4;
  rv(t, '.gauge', after, { scale: 0.8, y: 10, ease: 'back.out(1.7)' });
  if (fr != null) {
    countTo($('#gnum'), fr, t, after + 0.3, 1.4, (n) => n + '%');
    t.fromTo('#gfill', { width: '0%' }, { width: fr + '%', duration: 1.4, ease: 'power2.out' }, after + 0.3);
    t.call(() => { sound.sfx('crowd'); }, null, after + 1.7);
  }
  rv(t, '.solo', after + 1.6, { y: 20 });
  rv(t, '.snote', after + 1.9, { y: 10 });
  seekIfNeeded(t);
}
const speedPlaces = { 1: '1st', 2: '2nd', 3: '3rd' };
const points = (value) => value ? fmtSigned(value) : '0';
const shownCount = (value) => Number.isInteger(value) ? value : 'N/A';

function updateTeamRanking() {
  const ranking = V().teamRanking;
  const { fr, bench } = wrapNums(V().summary, CONFIG.benchmarkFail);
  setHtml($('.team-gauge'), fr == null ? '<strong>No deals made</strong>' :
    `<strong>${fr}% of deals failed</strong><div class="gbar" aria-hidden="true"><i style="width:${fr}%"></i><u style="left:${bench}%"></u></div><span>Benchmark: ${bench}%</span>`);
  $('.team-activity-note').hidden = ranking.activityComplete !== false;
  const blocked = new Set(revealOrder().filter(d => d.score.blocked).map(d => d.id));
  setHtml($('.team-rank tbody'), ranking.rows.map((row, i) => {
    const company = teamCompany(row);
    const out = blocked.has(row.dealId) ? 'blocked' : row.outcome;
    const outcome = Object.hasOwn(OUT_TXT, out) ? OUT_TXT[out] : '';
    const kind = row.kind ? kindSub(KINDS, row.kind) || kindShort(row.kind) : '';
    const badge = row.speed > 0 && speedPlaces[row.closePlace];
    const closeTime = Number.isFinite(row.closeMs) ? fmtTime(Math.floor(row.closeMs / 1000) * 1000) : '';
    const cue = row.proposals >= 2 && row.closed === 0 ? '2+ tries, no close' :
      row.proposals >= 2 && row.closed === 1 ? '2+ tries, one close' : '';
    return `<tr>
      <td class="team-rank-place">${i + 1}</td>
      <th scope="row"><span class="team-group">Group ${esc(row.grp)}</span>${company ? ' ' + esc(company) : ''}</th>
      <td class="team-deal">${row.dealId ? `${esc(kind)} ${outcome ? `<strong class="${out}">${outcome}</strong>` : ''}` : 'No deal'}</td>
      <td>${points(row.base)}</td>
      <td class="team-speed">${badge ? `<b class="speed-badge">${badge}</b> ` : ''}${points(row.speed)}${closeTime ? `<small>${closeTime}</small>` : ''}</td>
      <td>${points(row.manual)}</td>
      <td class="team-total">${points(row.total)}</td>
      <td>${shownCount(row.proposals)}</td><td>${shownCount(row.offers)}</td><td>${shownCount(row.closed)}</td>
      <td class="team-cue">${cue}</td>
    </tr>`;
  }).join(''));
}
const stageScale = () => { const st = $('#stage'); return st ? st.getBoundingClientRect().width / 1280 || 1 : 1; };
function s4Update() {
  if (!$('.s4r')) return; // the deal card is driven by its timeline
  const teamRank = !!$('.team-rank');
  if (teamRank !== !!rankingRows().length) drawRanking(revealOrder());
  else if (teamRank) updateTeamRanking();
}

/* ================= STEPS 5-6: mirrors ================= */
// Each case has two presenter-controlled beats: discussion, then outcome.
const caseFiles = [
  {
    title: 'Crocs + HEYDUDE', image: 'crocs-case.webp', key: 'mirror.crocs',
    setup: ['How could Crocs grow HEYDUDE?', 'Crocs announced a $2.5B price for HEYDUDE in December 2021. The deal closed in February 2022.', 'Crocs saw a market beyond clogs. Its global marketing and distribution could bring HEYDUDE slip-ons to more shoppers. Buying for both brands could lower costs.'],
    ask: 'What growth would justify paying $2.5B?',
    result: ['FY2025 report card', 'HEYDUDE sales fell 13.3% from the prior year to $715M.', 'Crocs reduced the value it carried on its books by $737M. That noncash charge included $430M for the HEYDUDE trademark and $307M for goodwill.'],
    transition: 'Which growth assumption would you test first? How?',
    source: 'Crocs acquisition announcement, Dec 2021',
    resultSource: 'Crocs FY2025 Form 10-K'
  },
  {
    title: 'Netflix bids for Warner Bros.', image: 'netflix-case.webp', key: 'mirror.netflix',
    setup: ['Two bidders, different businesses', 'Netflix agreed in December 2025 to buy WBD studios and streaming business, including HBO Max, after the planned separation of cable-heavy Discovery Global.', 'Paramount Skydance offered $31 a share for all of WBD.'],
    ask: 'Set a ceiling for the Netflix bid. Raise or walk away?',
    result: ['Netflix walks away', 'On February 26, 2026, Netflix declined to raise its offer. It said the price needed to match Paramount made the deal financially unattractive.', 'WBD signed with Paramount Skydance on February 27. Skydance closed the acquisition on October 6.'],
    transition: 'Now compare three ways to join forces and make your own pick.',
    source: 'Netflix statement, Feb 26, 2026 / WBD Form 8-K, Oct 6, 2026'
  }
];
let activeCase = 0;
let caseRevealed = false;
// A reload resumes the current discussion in this tab. A step change clears the bookmark.
const mirrorId = () => [S.room, S.view?.gen, S.step].join('/');
function mirrorSave(revealed, rewound = false) {
  history.replaceState({ ...history.state, caseBeat: { id: mirrorId(), revealed, rewound } }, '');
}
function mirrorLeave() {
  if (history.state?.caseBeat) {
    const state = { ...history.state };
    delete state.caseBeat;
    history.replaceState(state, '');
  }
}
function paintCase(revealed) {
  const c = caseFiles[activeCase];
  const [heading, ...lines] = revealed ? c.result : c.setup;
  $('.mtag').textContent = c.title;
  $('.s5 h2').textContent = heading;
  $('.mlines').innerHTML = lines.map(line => `<li>${esc(line)}</li>`).join('');
  $('.case-file small').textContent = (revealed && c.resultSource) || c.source;
  $('.mask').textContent = revealed ? c.transition : c.ask;
  $('.s5').classList.toggle('reported', revealed);
  caseRevealed = revealed;
}
function mirrorEntrance(settled) {
  const t = newTl();
  if (settled || !t || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (activeCase === 0) {
    rv(t, '.shoe-case .mtag, .shoe-case h2', 0, { y: 8 });
    rv(t, '.shoe-case li:first-child', 0.7, { y: 12 });
    rv(t, '.shoe-case li:nth-child(2), .shoe-case small', 3.3, { y: 12 });
    rv(t, '.shoe-case .mask', 5.8, { y: 8 });
  } else {
    rv(t, '.mtext', 0, { y: 16 });
    rv(t, '.mask', 0.5);
  }
  seekIfNeeded(t);
}
function mirrorBeat(following = false) {
  if (caseRevealed) return false;
  // A delayed forward echo must respect a presenter who deliberately reopened the question.
  const saved = history.state?.caseBeat;
  if (following && saved?.id === mirrorId() && saved.rewound) return false;
  finishTl();
  paintCase(true);
  mirrorSave(true);
  if (activeCase === 0) mirrorEntrance(false);
  sound.sfx('flip');
  return true;
}
function mirrorPrevious() {
  if (!caseRevealed || activeCase !== S.step - 5 || !$('.case-file.reported')) return false;
  finishTl();
  paintCase(false);
  mirrorSave(false, true);
  return true;
}
const mirrorLabel = () => caseRevealed ? '' : activeCase === 0 ? 'Show report card' : 'Reveal the Netflix decision';
function mirrorMount(i) {
  activeCase = i;
  const c = caseFiles[i];
  screen().innerHTML = `<section class="s5 case-file${i === 0 ? ' shoe-case' : ''}"><div class="mpic">${mirrorArt(c.key)}<img src="./${c.image}" alt="${i === 0 ? 'A green Crocs clog above a canvas HEYDUDE slip-on' : ''}" hidden></div>
    <div class="mtext"><div class="mtag"></div><h2></h2><ul class="mlines"></ul><small></small></div>
    <div class="mask"></div></section>`;
  const img = $('.mpic > img');
  img.onload = () => { img.hidden = false; };
  if (img.complete && img.naturalWidth) img.hidden = false;
  const saved = history.state?.caseBeat;
  const restored = saved?.id === mirrorId() ? saved.revealed : undefined;
  paintCase(S.mountDone || (restored ?? (seekT != null && !/[?&]answer=0/.test(location.search))));
  if (S.mountDone || restored === undefined) mirrorSave(caseRevealed);
  mirrorEntrance(S.mountDone || restored !== undefined);
}

/* ================= STEP 7: drill board ================= */
function drillStage() {
  const d = S.view?.drill;
  if (d?.revealed) return 'released';
  if (S.demo === null && S.view?.phase !== 'drill') return 'intro';
  return d?.stage || 'open';
}
function s7Mount() {
  newTl();
  drill.debrief = false;
  const stage = drillStage();
  if (stage === 'intro') {
    screen().innerHTML = `<section class="s7 grocery-story" data-stage="intro">
      <div class="grocery-copy"><p class="grocery-kicker">DoorDash + Instacart</p>
      <h1>Who fills the grocery cart?</h1>
      <h2>DoorDash brings the delivery network</h2>
      <p>Its app connects customers to local stores. Dashers deliver orders across a platform spanning more than 40 countries.</p>
      <h2>Instacart brings the grocery aisle online</h2>
      <p>The grocer makes the sale. Shoppers pick items and find substitutes. Instacart powers online ordering for nearly 100,000 stores.</p>
      <p class="grocery-question">How much control does DoorDash need: acquire, merge, or ally?</p></div>
      <div class="grocery-photo" aria-hidden="true"></div></section>`;
    return;
  }
  if (stage === 'released') {
    screen().innerHTML = `<section class="s7 grocery-release" data-stage="released">
      <div class="grocery-verdict"><p class="grocery-kicker">DoorDash + Instacart · Announced choice</p>
      <h1 id="dtask" class="answer">Acquire</h1>
      <p id="dfact">DoorDash agreed to buy Instacart for $65 per share.<br>Shareholder and regulatory approvals are pending.</p>
      <p class="grocery-tally"></p></div></section>`;
    s7Update(true);
    return;
  }
  const cols = ['acquire', 'merge', 'ally'].map((k) => {
    const o = DRILL.options[k];
    const row = (txt, kind, i, sign) => `<div class="dr ${kind}" data-k="${k}" data-t="${kind === 'pro' ? 'pros' : 'cons'}" data-i="${i}"><i class="fill"></i><span class="tx"><em>${sign}</em><span class="tt">${esc(txt)}</span></span><b class="nn">0</b></div>`;
    return `<div class="dcol" style="--c:${KCOL[k]}"><h3>${esc(o.label)}</h3>${o.pros.map((t, i) => row(t, 'pro', i, '+')).join('')}<div class="dsep"></div>${o.cons.map((t, i) => row(t, 'con', i, '−')).join('')}</div>`;
  }).join('');
  screen().innerHTML = `<div class="s7" data-stage="open">
    <div class="dtop">
      <div class="dlead"><div class="dhead"><div class="dtag">STRATEGY DRILL</div><div class="dlogos">${logoArt('doordash')}<span class="mplus">+</span>${logoArt('instacart')}</div></div><div class="dmid" id="dmid"><div class="dtask" id="dtask">${esc(DRILL_ASK)}</div><div class="dfact" id="dfact">Choose one reason for and one against each option.</div></div></div>
      <div class="dright"><div class="dq"><div id="qr2"></div></div><div class="dcnt"><b id="dcount">0</b><span id="dcntl">answers in</span></div></div>
    </div>
    <div class="board">${cols}</div>
    <div class="fin" id="fin"><div class="lab">FINAL PICK</div><div class="race"><div data-f="acquire" style="--c:${KCOL.acquire}"></div><div data-f="merge" style="--c:${KCOL.merge}"></div><div data-f="ally" style="--c:${KCOL.ally}"></div></div></div></div>`;
  drawJoinQR('#qr2', 84);
  // a row that would still need 3 lines at 28 px gets 26 px (two lines), so nothing is clipped
  $$('.dr').forEach((el) => { const tt = $('.tt', el); if (tt && tt.offsetHeight > 28 * 2 + 4) el.classList.add('tight'); });
  if (S.mountDone) showDebrief(false);
  s7Update(true);
}
const DRILL_ASK = 'On your phone: compare all three, then pick.';
const DRILL_DEBRIEF = 'Hands up: why your pick over the others?';
const drill = { debrief: false };
function showDebrief(anim) {
  const el = $('#dtask');
  if (!el) return;
  drill.debrief = true;
  el.textContent = DRILL_DEBRIEF;
  el.classList.add('debrief');
  if (el.parentElement) el.parentElement.classList.add('debrief');
  const g = gsap();
  if (anim && g) { g.fromTo(el, { opacity: 0, scale: 0.85 }, { opacity: 1, scale: 1, duration: 0.45, ease: 'back.out(2)' }); sound.sfx('flip'); }
}
function drillBeat() {
  if (drillStage() !== 'open' || drill.debrief || S.view?.drill?.revealed || !$('#dtask')) return false;
  finishTl();
  showDebrief(true);
  return true;
}
const drillLabel = () => (drillStage() === 'open' && !drill.debrief && !S.view?.drill?.revealed && $('#dtask') ? 'Debrief' : '');
let lastCount = -1;
function s7Update(first) {
  const slide = $('.s7');
  if (!slide) return;
  if (slide.dataset.stage === 'released') {
    const f = S.view?.drill?.finals || {};
    const line = 'Class picks · Acquire ' + (f.acquire || 0) + ' · Merge ' + (f.merge || 0) + ' · Ally ' + (f.ally || 0);
    const el = $('.grocery-tally', slide);
    if (el.textContent !== line) el.textContent = line;
    return;
  }
  if (!$('#dcount')) return;
  const tally = (S.view && S.view.drill) || null;
  if (!tally) return;
  const count = tally.count || 0;
  const dc = $('#dcount');
  const dl = $('#dcntl');
  if (dl) dl.textContent = count === 1 ? 'answer in' : 'answers in';
  if (dc.textContent !== String(count)) {
    dc.textContent = count;
    const g = gsap();
    if (g && !first && count > lastCount) g.fromTo(dc, { scale: 1.5 }, { scale: 1, duration: 0.4, ease: 'back.out(3)' });
    if (!first && count > lastCount) sound.sfx('join');
  }
  lastCount = count;
  $$('.dr').forEach((el) => {
    const arr = tally[el.dataset.k] && tally[el.dataset.k][el.dataset.t];
    const n = (arr && arr[+el.dataset.i]) || 0;
    $('.nn', el).textContent = n;
    $('.fill', el).style.width = count ? Math.min(100, (n / count) * 100) + '%' : '0%';
    el.classList.toggle('empty', count > 0 && n === 0);
  });
  const f = tally.finals || {};
  const total = (f.acquire || 0) + (f.merge || 0) + (f.ally || 0);
  ['acquire', 'merge', 'ally'].forEach((k) => {
    const el = $(`#fin [data-f="${k}"]`);
    if (!el) return;
    const n = f[k] || 0;
    el.style.flexGrow = total ? Math.max(n, 0.0001) : 1;
    el.classList.toggle('zero', !n);
    el.textContent = n ? `${DRILL.options[k].label} ${n}` : '';
  });
  $('#fin').classList.toggle('waiting', !total);
}

/* ================= STEP 8: wrap ================= */
let wrapSig = '';
const tallyInner = (c) => `<span class="ok">${c.success} success</span><span class="mh">${c.meh} meh</span><span class="bd">${c.failed} failed</span>`;
function s8Mount() {
  const v = V();
  const { fr, bench, counts: c, sig } = wrapNums(v.summary, CONFIG.benchmarkFail);
  wrapSig = sig;
  const tally = fr != null ? `<div class="wtally rv">${tallyInner(c)}</div>` : '';
  screen().innerHTML = `<div class="s8">
    ${brand()}
    <div class="wmain">
      ${fr == null ? '<h1 class="rv">Your room made no deals.</h1>' : `<div class="wl rv">Your room</div><div class="wnum rv" id="wnum">0%</div><div class="wl rv">of deals failed</div>`}
      <div class="wbar rv"><div class="wfill" id="wfill"></div><div class="wmark" style="left:${bench}%"><u></u><span>Benchmark: ${bench}%</span></div></div>
      ${tally}
    </div>
    <div class="wfoot"><div class="ex rv">Choose the deal whose benefits justify its price and risks.</div><div class="back rv">Thanks for playing.</div><div class="snote8 rv">${esc(SOURCES_NOTE)}</div></div></div>`;
  const t = newTl();
  rv(t, '.wl', 0, { y: 20, s: 0.4 });
  rv(t, '.wnum', 0.3, { scale: 0.5, y: 0, ease: 'back.out(1.7)', d: 0.8 });
  if (fr != null && t) {
    countTo($('#wnum'), fr, t, 0.6, 1.6, (n) => n + '%');
    t.fromTo('#wfill', { width: '0%' }, { width: fr + '%', duration: 1.6, ease: 'power2.out' }, 0.6);
  } else if (fr != null) { $('#wnum').textContent = fr + '%'; $('#wfill').style.width = fr + '%'; }
  rv(t, '.wbar', 0.5, { y: 20 });
  rv(t, '.wtally', 2.3, { y: 20 });
  rv(t, '.ex', 3.2, { y: 24 });
  rv(t, '.back', 4.2, { y: 24 });
  rv(t, '.snote8', 4.8, { y: 10 });
  if (t) { sfxAt(t, 2.2, 'crowd'); t.call(() => FX.confetti(50), null, 2.2); }
  seekIfNeeded(t);
}
// A deal undone or added from the M panel at the wrap: the server's summary changes, so the numbers follow it (the
// phones' wrap does the same). Deals appearing or all going away rebuilds the screen, finished, with no confetti.
function s8Update() {
  if (!$('.s8')) return;
  const { fr, bench, counts: c, sig } = wrapNums(V().summary, CONFIG.benchmarkFail);
  if (sig === wrapSig) return;
  const hadNum = !!$('#wnum');
  wrapSig = sig;
  finishTlQuiet();
  if (hadNum !== (fr != null)) { s8Mount(); finishTlQuiet(); return; }
  if (fr == null) return;
  $('#wnum').textContent = fr + '%';
  $('#wfill').style.width = fr + '%';
  const wt = $('.wtally');
  if (wt) wt.innerHTML = tallyInner(c);
  const mk = $('.wmark');
  if (mk) { mk.style.left = bench + '%'; $('span', mk).textContent = 'Benchmark: ' + bench + '%'; }
  const g = gsap();
  if (g) g.fromTo('#wnum', { scale: 1.25 }, { scale: 1, duration: 0.4, ease: 'back.out(2.5)' });
}

/* ================= registry ================= */
export const screens = [
  { mount: s0Mount, update: () => s0Update(false), onEvent: s0Event },
  { mount: s2Mount, buildPass: 1 },
  // the rules end on their key line (the market duration and one deal per company): the first → always just finishes the build
  { mount: s2Mount, buildPass: 1 },
  { mount: s3Mount, update: () => s3Update(false), onEvent: s3Event, tick: s3Tick },
  { mount: s4Mount, update: s4Update },
  { mount: () => mirrorMount(0), beat: mirrorBeat, previousBeat: mirrorPrevious, leave: mirrorLeave, beatLabel: mirrorLabel, buildPass: 0 },
  { mount: () => mirrorMount(1), beat: mirrorBeat, previousBeat: mirrorPrevious, leave: mirrorLeave, beatLabel: mirrorLabel, buildPass: 0 },
  { mount: s7Mount, needsMount: () => $('.s7')?.dataset.stage !== drillStage(), update: () => s7Update(false), beat: drillBeat, beatLabel: drillLabel },
  { mount: s8Mount, update: s8Update },
];
export { markArt, KIND_EMOJI };
