// THE DEAL FLOOR projector: shared helpers and the one mutable store every present/*.js module reads.
import * as DATA from '../shared/data.js';
import * as E from '../shared/engine.js';

export { DATA, E };
export const { COMPANIES, TAGS, TERMS, KINDS, SOLO_FACTS, MIRRORS, DRILL, SOURCES_NOTE } = DATA;
export const ROLES = E.ROLES;
export const CONFIG = E.CONFIG;
export const STEP_PHASE = E.STEP_PHASE;
export const LAST_STEP = 8;

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const byId = Object.fromEntries(COMPANIES.map((c) => [c.id, c]));
export const nameOf = (id) => (byId[id] ? byId[id].name : String(id));
export const kindLabel = (k) => (KINDS[k] ? KINDS[k].label : String(k || ''));
export const kindShort = (k) => (k === 'buy' ? 'BUY' : k === 'merge' ? 'MERGE' : 'TEAM UP');
export const kindGroup = (k) => (KINDS[k] ? KINDS[k].group : 'ally');
export const KCOL = { acquire: '#FF4D5E', merge: '#2EE59D', ally: '#3BA7FF' };
export const kindColor = (k) => KCOL[kindGroup(k)] || KCOL.ally;
export const safe = (fn, fb) => { try { const v = fn(); return v === undefined ? fb : v; } catch (e) { console.warn(e); return fb; } };
export const fmtSigned = (n) => (n >= 0 ? '+' + n : '−' + Math.abs(n));
export const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
export const rand = (a, b) => a + Math.random() * (b - a);
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export const gsap = () => window.gsap || null;

// Delayed presenter work belongs to one mount, including a return to the same step.
const sceneTimers = new Set();
export function sceneLater(fn, ms) {
  const timer = setTimeout(() => { sceneTimers.delete(timer); fn(); }, ms);
  sceneTimers.add(timer);
}
export function clearSceneTimers() {
  for (const timer of sceneTimers) clearTimeout(timer);
  sceneTimers.clear();
}

export const qs = new URLSearchParams(location.search);
export const demo = qs.has('demo') ? clamp(parseInt(qs.get('demo'), 10) || 0, 0, LAST_STEP) : null;
export const animDemo = qs.get('anim') === '1';
// ?t=SECONDS seeks every screen timeline to that time and holds it (used for screenshots).
export const seekT = qs.has('t') ? parseFloat(qs.get('t')) : null;

// Roles: engine ids to art keys and emoji fallbacks.
export const ROLE_ART = { ceo: 'role.ceo', cfo: 'role.cfo', dd: 'role.diligence', integ: 'role.integration', board: 'role.board' };
export const ROLE_EMOJI = { ceo: '\u{1F9ED}', cfo: '\u{1F9EE}', dd: '\u{1F50D}', integ: '\u{1F9E9}', board: '\u{1F4E3}' };
export const ROLE_ORDER = ['ceo', 'cfo', 'dd', 'integ', 'board'];
export const AVATARS = ['\u{1F98A}', '\u{1F43C}', '\u{1F981}', '\u{1F42F}', '\u{1F438}', '\u{1F419}', '\u{1F984}', '\u{1F427}', '\u{1F989}', '\u{1F422}', '\u{1F98B}', '\u{1F42C}'];
export const AV_HUE = [18, 200, 40, 30, 120, 340, 280, 190, 50, 150, 310, 210];

// The store. One object so modules never hold stale copies.
export const S = {
  view: null,        // latest presenterView (or fakeGame in demo)
  prev: null,        // the view before it
  step: 0,
  started: false,    // false while the Start screen is up
  status: 'connecting',
  room: null,
  key: null,
  skew: 0,           // server clock minus local clock (ms)
  conn: null,
  client: null,
  revealIdx: 0,      // step 4: which deal the projector is showing (index into revealOrder)
  hintsOn: true,
  demo,
};

// Order the deals are revealed in: worst first, best last (a countdown to the winner).
export function revealOrder(view = S.view) {
  const ds = (view && view.deals) || [];
  return ds.slice().sort((a, b) => (a.score.value - b.score.value) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
}
export const nowMs = () => Date.now() + S.skew;
export function timeLeftMs() {
  const t = S.view && S.view.timer;
  if (!t) return CONFIG.dealSeconds * 1000;
  if (t.paused) return Math.max(0, t.left || 0);
  if (!t.endsAt) return (t.seconds || CONFIG.dealSeconds) * 1000;
  return Math.max(0, t.endsAt - nowMs());
}
export function fmtTime(ms) {
  const s = Math.ceil(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
export function teamOf(co) { return ((S.view && S.view.teams) || []).find((t) => t.co === co) || null; }
export function dealOf(co) { return ((S.view && S.view.deals) || []).find((d) => d.a === co || d.b === co) || null; }
export function groupLabel(g, house) { return g != null ? 'GROUP ' + g : house ? 'COMPUTER' : 'GROUP ?'; }
export function rankingRows(view = S.view) {
  const rows = view?.teamRanking?.rows;
  return Array.isArray(rows) ? rows : [];
}
export function teamCompany(row) { return row.name || (row.co ? nameOf(row.co) : ''); }
export function pageUrl(sub) {
  const u = new URL('../' + sub + '/', location.href);
  u.search = '';
  u.hash = '';
  if (S.room) u.searchParams.set('r', S.room);
  return u.href;
}
export const joinUrl = () => pageUrl('play');
export const shortUrl = (u) => u.replace(/^https?:\/\//, '');
// The join link as HTML that wraps only after a dot (a long online address never splits inside a word).
export const hostHtml = (host = location.host) => String(host).split('.')
  .map((p, i, a) => `<span class="nw">${esc(p)}${i < a.length - 1 ? '.' : '/play'}</span>`).join('<wbr>');
