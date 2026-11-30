// THE DEAL FLOOR phone: art loader. Art is optional: every image has an emoji / CSS fallback.
// Phones load only the small `thumb` WebP of each manifest key (SPEC section 9).
import { COMPANIES } from '../shared/data.js';

let MANIFEST = null;
const loaded = new Set();
const listeners = [];

export const BY_CO = Object.fromEntries(COMPANIES.map((c) => [c.id, c]));

let pendingManifest = null;
export function loadManifest() {
  if (MANIFEST) return Promise.resolve(MANIFEST);
  if (!pendingManifest) pendingManifest = fetchManifest().finally(() => { pendingManifest = null; });
  return pendingManifest;
}

async function fetchManifest() {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), 4000) : null;
  try {
    const r = await fetch('../assets/manifest.json', { cache: 'no-cache', signal: ctl ? ctl.signal : undefined });
    if (r.ok) {
      MANIFEST = await r.json();
      listeners.forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
    }
  } catch (e) { /* art is optional */ } finally { clearTimeout(timer); }
  return MANIFEST;
}
export function onManifest(f) { listeners.push(f); }

// fx.confetti (the sprite of glossy pieces) for the Deal made! and Sent! bursts. Loaded once the manifest is in, so a
// burst never waits on it; null until it has loaded (ui.js confetti then falls back to its plain CSS pieces).
let confettiImg = null;
export function confettiSprite() {
  const url = artUrl('fx.confetti');
  if (!url || typeof Image === 'undefined') return null;
  if (!confettiImg) { confettiImg = new Image(); confettiImg.decoding = 'async'; confettiImg.src = url; }
  return confettiImg.complete && confettiImg.naturalWidth ? url : null;
}
listeners.push(() => { try { confettiSprite(); } catch (e) { /* art is optional */ } });
export function hasArt() { return !!MANIFEST; }

export function artUrl(key) {
  const e = MANIFEST && MANIFEST[key];
  if (!e) return null;
  const f = e.thumb || e.file;
  return f ? '../assets/' + String(f).replace(/^\/+/, '') : null;
}

// Logos come in very different shapes (Celsius is taller than wide, DoorDash much wider than tall). Fit by height, the
// square ones look tiny next to the wordmarks, so a square-ish logo gets class 'sq' (drawn larger in play.css) and a
// very wide one 'wide'. Same rule as the projector (present/art.js).
const shapes = new Map();   // url -> width / height
function logoShape(wrap, r) {
  if (!wrap.classList.contains('logo') || !(r > 0)) return;
  wrap.classList.toggle('sq', r < 1.6);
  wrap.classList.toggle('wide', r > 5);
}

// <span class="art"> fallback text + <img> on top (hidden until it loads; removed if it fails).
export function art(key, fallback, cls) {
  const wrap = document.createElement('span');
  wrap.className = 'art ' + (cls || '');
  const fb = document.createElement('span');
  fb.className = 'art-fb';
  if (fallback && fallback.nodeType) fb.append(fallback); else fb.textContent = fallback || '';
  wrap.append(fb);
  const url = artUrl(key);
  if (url) {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    if (loaded.has(url)) img.className = 'ok';
    if (shapes.has(url)) logoShape(wrap, shapes.get(url));
    img.addEventListener('load', () => {
      loaded.add(url); img.classList.add('ok'); wrap.classList.add('has-img');
      if (img.naturalWidth && img.naturalHeight) { shapes.set(url, img.naturalWidth / img.naturalHeight); logoShape(wrap, shapes.get(url)); }
    });
    img.addEventListener('error', () => { img.remove(); wrap.classList.add('nofile'); });
    img.src = url;
    wrap.append(img);
    if (loaded.has(url)) wrap.classList.add('has-img');
  } else {
    wrap.classList.add('nofile');
  }
  return wrap;
}

export const ROLE_ART = { ceo: 'role.ceo', cfo: 'role.cfo', dd: 'role.diligence', integ: 'role.integration', board: 'role.board' };
export const ROLE_EMOJI = { ceo: '\u{1F9ED}', cfo: '\u{1F9EE}', dd: '\u{1F50D}', integ: '\u{1F9E9}', board: '\u{1F4E3}' };
// BUY uses the coin pile, not kind.buy (a gavel): the gavel means regulators and BLOCKED, so a BUY offer must not look blocked.
export const KIND_ART = { buy: 'fx.coins', merge: 'kind.merge', contract: 'kind.contract', stake: 'kind.stake', jv: 'kind.jv', team: 'kind.ally' };
export const KIND_EMOJI = { buy: '\u{1F4B0}', merge: '\u{2728}', contract: '\u{1F4DC}', stake: '\u{1F967}', jv: '\u{1F3D7}️', team: '\u{1F91D}' };
export const RISK_EMOJI = { culture: '\u{1F5E3}️', diligence: '\u{1F50E}', overpay: '\u{1F4B8}', integration: '\u{1F50C}', misalign: '\u{1F9ED}', regulatory: '\u{2696}️', learning: '\u{1F4A1}' };
export const STAMP_ART = { success: 'stamp.success', meh: 'stamp.meh', failed: 'stamp.failed', blocked: 'stamp.blocked' };
export const AVATARS = ['\u{1F98A}', '\u{1F43C}', '\u{1F981}', '\u{1F419}', '\u{1F984}', '\u{1F438}', '\u{1F42F}', '\u{1F989}', '\u{1F433}', '\u{1F996}', '\u{1F427}', '\u{1F41D}'];
export const AVATAR_COLORS = ['#F26722', '#3BA7FF', '#F5C451', '#8B5CF6', '#E8336D', '#2EE59D', '#FF8A3D', '#5BC0BE', '#4C8DFF', '#7BD34A', '#9AA5FF', '#FFC83D'];

export function roleBadge(role, cls) {
  return art(ROLE_ART[role] || 'role.' + role, ROLE_EMOJI[role] || '\u{2B50}', 'role-badge ' + (cls || ''));
}
export function kindArt(kind, cls) {
  return art(KIND_ART[kind], KIND_EMOJI[kind] || '\u{1F91D}', 'kind-art ' + (cls || ''));
}

// Real logo on a white chip; fallback is the company name in its brand colour.
export function logo(id, cls) {
  const c = BY_CO[id];
  const name = c ? c.name : String(id);
  const fb = document.createElement('span');
  fb.className = 'logo-fb';
  fb.textContent = name;
  if (c) fb.style.color = c.color;
  return art('logo.' + id, fb, 'logo ' + (cls || ''));
}
// Extra logos used by the drill (not in COMPANIES).
export function logoByName(slug, name, cls) {
  const fb = document.createElement('span');
  fb.className = 'logo-fb';
  fb.textContent = name;
  return art('logo.' + slug, fb, 'logo ' + (cls || ''));
}

// Product art tile; fallback is a coloured disc with the company initial.
export function product(id, cls) {
  const c = BY_CO[id];
  const fb = document.createElement('span');
  fb.className = 'prod-fb';
  fb.textContent = c ? c.name.charAt(0) : '?';
  if (c) fb.style.background = 'radial-gradient(circle at 30% 25%, ' + c.color + 'ff, ' + c.color + '66)';
  return art('co.' + id, fb, 'prod ' + (cls || ''));
}

export function avatar(av, size) {
  const i = Number.isFinite(av) ? ((av % 12) + 12) % 12 : 0;
  const s = document.createElement('span');
  s.className = 'avatar' + (size ? ' ' + size : '');
  s.textContent = AVATARS[i];
  s.style.setProperty('--av', AVATAR_COLORS[i]);
  return s;
}
