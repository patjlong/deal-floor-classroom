// Art helper: reads assets/manifest.json (and assets/motion/manifest.json) and draws images with CSS/emoji fallbacks.
// Every art box has a fallback underneath. When the real image loads (class "ok") the fallback hides; when the file or the
// manifest is missing the fallback simply stays. Nothing here can throw.
import { byId, esc, COMPANIES, ROLE_ART, ROLE_EMOJI, sceneLater, $$ } from './common.js';

let M = {};
let MOTION = {};
const BASE = '../assets/';

// Each manifest gets a deadline (headers and body): a stalled request on campus Wi-Fi leaves the fallbacks up and the
// page carries on, instead of waiting forever.
export const MANIFEST_MS = 4000;
async function getJson(url) {
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  let t = null;
  const timeout = new Promise((_, rej) => { t = setTimeout(() => { try { if (ac) ac.abort(); } catch (e) { /* ignore */ } rej(new Error('timeout')); }, MANIFEST_MS); });
  try {
    return await Promise.race([(async () => {
      const r = await fetch(url, { cache: 'no-cache', signal: ac ? ac.signal : undefined });
      return r.ok ? await r.json() : null;
    })(), timeout]);
  } catch (e) {
    return null;
  } finally { clearTimeout(t); }
}
export async function loadManifests() {
  const [m, mo] = await Promise.all([getJson(BASE + 'manifest.json'), getJson(BASE + 'motion/manifest.json')]);
  M = m && typeof m === 'object' ? m : {};
  MOTION = mo && typeof mo === 'object' ? mo : {};
}
export const motionManifest = () => MOTION;
export const motionUrl = (key) => (MOTION[key] && MOTION[key].file ? BASE + MOTION[key].file : null);
export const hasArt = (key) => !!M[key];
export function artUrl(key, variant) {
  const e = M[key];
  if (!e) return null;
  const f = (variant && e[variant]) || e.file;
  return f ? BASE + f : null;
}

const CO_EMOJI = {
  pepsico: '\u{1F964}', poppi: '\u{1F379}', 'coca-cola': '\u{1F964}', olipop: '\u{1F964}', celsius: '⚡', 'liquid-death': '\u{1F480}',
  'dutch-bros': '☕', nike: '\u{1F45F}', skims: '\u{1F457}', spotify: '\u{1F3A7}', netflix: '\u{1F3AC}', uber: '\u{1F697}',
  waymo: '\u{1F916}', doordash: '\u{1F6CD}️',
};
// BUY is a money bag and the coin pile (fx.coins), never the gavel: the gavel means regulators and BLOCKED.
export const KIND_EMOJI = { buy: '\u{1F4B0}', merge: '\u{1F517}', ally: '\u{1F91D}', contract: '\u{1F4DC}', stake: '\u{1F967}', jv: '\u{1F3D7}️' };
const RISK_EMOJI = { culture: '\u{1F620}', diligence: '\u{1F575}️', overpay: '\u{1F4B8}', integration: '\u{1F50C}', misalign: '↔️', regulatory: '⚖️', learning: '\u{1F3C3}' };
const STAMP_COL = { success: '#2EE59D', meh: '#F5C451', failed: '#FF4D5E', blocked: '#C0283C' };

// <span class="art"> with a fallback and an <img> that hides the fallback once it loads.
function artBox(cls, key, variant, fbHtml, alt) {
  const u = artUrl(key, variant);
  const img = u ? `<img src="${esc(u)}" alt="${esc(alt || '')}" draggable="false" decoding="async">` : '';
  return `<span class="art ${cls}">${img}<span class="fb">${fbHtml}</span></span>`;
}

// Product art for a company (the real signature product, on its podium). `big` uses the full file, otherwise the 256 px
// thumb. Always the still, so all 14 floor tiles match and the reveal never shows a can turned away from the room.
export function coArt(id, big = false) {
  const c = byId[id] || { color: '#6a5acd', name: id };
  const fb = `<span class="fbdisc" style="--c:${c.color}"><i>${CO_EMOJI[id] || '\u{1F3E2}'}</i></span>`;
  return artBox('co', 'co.' + id, big ? 'file' : 'thumb', fb, c.name);
}
// One spin of the company's 3D can (motion.can.<id>, when the motion manifest has one) over its still, for a moment
// that deserves life (a claim, a deal). The video plays once, then goes, and the still with its podium is back.
export function spinCan(root, id) {
  const mv = motionUrl('motion.can.' + id);
  const box = root && root.querySelector ? root.querySelector('.art.co') : null;
  if (!mv || !box || box.querySelector('video')) return;
  const v = document.createElement('video');
  v.className = 'canv';
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = mv;
  let gone = false;
  const end = () => { if (gone) return; gone = true; box.classList.remove('vplay'); v.remove(); };
  v.addEventListener('ended', end);
  v.addEventListener('error', end);
  box.insertBefore(v, box.firstChild);
  try { const p = v.play(); if (p && p.catch) p.catch(end); } catch (e) { end(); }
  sceneLater(end, 6000);
}
// Logo for dark backgrounds. Fallback: the name in the company colour.
export function logoArt(id, cls = '') {
  const c = byId[id] || { color: '#fff', name: String(id) };
  const names = { crocs: 'crocs', heydude: 'HEYDUDE', paramount: 'Paramount', 'warner-bros-discovery': 'Warner Bros. Discovery', instacart: 'instacart', dell: 'DELL', emc: 'EMC' };
  const label = names[id] || c.name;
  const u = artUrl('logo.' + id, 'white');
  const img = u ? `<img src="${esc(u)}" alt="${esc(label)}" draggable="false" decoding="async">` : '';
  return `<span class="art logo ${cls}">${img}<span class="fb"><b style="color:${c.color && id in byId ? 'color-mix(in srgb,' + c.color + ' 55%,#fff)' : '#fff'}">${esc(label)}</b></span></span>`;
}
export function kindArt(k) {
  const grp = k === 'buy' ? 'buy' : k === 'merge' ? 'merge' : k;
  return artBox('kind', grp === 'buy' ? 'fx.coins' : 'kind.' + grp, 'thumb', `<span class="fbicon">${KIND_EMOJI[grp] || '\u{1F91D}'}</span>`, k);
}
export function roleArt(role) {
  return artBox('role', ROLE_ART[role] || 'role.ceo', 'thumb', `<span class="fbicon gold">${ROLE_EMOJI[role] || '⭐'}</span>`, role);
}
export function riskArt(term) {
  return artBox('risk', 'risk.' + term, 'thumb', `<span class="fbicon">${RISK_EMOJI[term] || '⚠️'}</span>`, term);
}
export function mirrorArt(key) {
  return artBox('mirror', key, 'file', '', key);
}
export function drillArt() {
  return artBox('mirror', 'drill.delivery', 'file', '', 'delivery');
}
export function stampArt(outcome, text) {
  const col = STAMP_COL[outcome] || '#fff';
  return `<span class="art stamp ${outcome}" style="--sc:${col}">${artUrl('stamp.' + outcome, 'file') ? `<img src="${esc(artUrl('stamp.' + outcome, 'file'))}" alt="" draggable="false">` : ''}<span class="fb"></span><b>${esc(text)}</b></span>`;
}
export function markArt() {
  return artBox('mark', 'title.mark', 'file', '<span class="fbmark">\u{1F528}\u{1F91D}</span>', '');
}
export function roleBadgeHtml(role) { return roleArt(role); }

// Global load/error listeners (capture phase, so they see <img> events without per-element handlers).
export function installImageHooks() {
  document.addEventListener('load', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.parentElement && t.parentElement.classList.contains('art')) { t.parentElement.classList.add('ok'); logoShape(t); }
  }, true);
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'IMG' || t.tagName === 'VIDEO') && t.parentElement && t.parentElement.classList.contains('art')) t.remove();
  }, true);
  document.addEventListener('playing', (e) => {
    const t = e.target;
    if (t && t.tagName === 'VIDEO' && t.classList.contains('canv') && t.parentElement) t.parentElement.classList.add('vplay');
  }, true);
}
// Logos come in very different shapes (Celsius is taller than wide, DoorDash 8.5 times wider than tall). Fitting them
// all by height makes the square ones tiny next to the wordmarks, so a square-ish logo gets class 'sq' (drawn larger)
// and a very wide one 'wide'.
function logoShape(img) {
  const box = img.parentElement;
  if (!box || !box.classList.contains('logo') || !img.naturalHeight) return;
  const r = img.naturalWidth / img.naturalHeight;
  box.classList.toggle('sq', r < 1.6);
  box.classList.toggle('wide', r > 5);
}
// Images that finished loading before the hook ran (cache hits): mark them.
export function sweepImages(root = document) {
  $$('.art:not(.ok) > img', root).forEach((img) => { if (img.complete && img.naturalWidth > 0) { img.parentElement.classList.add('ok'); logoShape(img); } });
}

// Set CSS background variables for the full-bleed backgrounds, only if the file really loads.
export function applyBackgrounds() {
  const set = (name, key) => {
    const u = artUrl(key, 'file');
    if (!u) return;
    const im = new Image();
    im.onload = () => document.documentElement.style.setProperty(name, `url("${u}")`);
    im.src = u;
  };
  set('--bg-stage', 'bg.stage');
  set('--bg-reveal', 'bg.reveal');
}
export const allCompanyIds = () => COMPANIES.map((c) => c.id);
