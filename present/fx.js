// Effects layer: coin showers, fusing tiles, handshake rings, gavel slam, flying offers, confetti, Blender motion clips.
// All coordinates are stage pixels (1280x720). Everything degrades to nothing if GSAP is missing.
import { $, gsap, rand, esc } from './common.js';
import { artUrl, motionManifest, motionUrl, hasArt } from './art.js';

const layer = () => $('#fx');
const motionLayer = () => $('#motion');

function el(html, parent = layer()) {
  if (!parent) return null;
  const t = document.createElement('div');
  t.innerHTML = html.trim();
  const n = t.firstElementChild;
  parent.appendChild(n);
  return n;
}
const done = (n) => () => { if (n && n.parentNode) n.parentNode.removeChild(n); };

/* ---------- Blender motion overlays (optional) ---------- */
const pool = {};
const playback = new WeakMap();
export function preloadMotion() {
  const m = motionManifest();
  const ml = motionLayer();
  if (!ml) return;
  Object.keys(m).forEach((key) => {
    const info = m[key];
    if (!info || !info.file || pool[key]) return;
    if (/^motion\.(intro|stage)$/.test(key)) return; // full-frame loops are handled by the Start screen and background
    if (/^motion\.can\./.test(key)) return;
    const url = motionUrl(key);
    if (!url) return;
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.className = 'mv';
    v.src = url;
    v.addEventListener('error', () => { delete pool[key]; v.remove(); });
    v.addEventListener('ended', () => { if (v.ended) v.style.display = 'none'; });
    ml.appendChild(v);
    pool[key] = v;
  });
}
// Play a clip centred on (x, y) at w x h. Returns true if a clip is playing.
export function playMotion(key, x, y, w, h) {
  const v = pool[key];
  if (!v) return false;
  try {
    const attempt = {};
    playback.set(v, attempt);
    v.style.cssText = `display:block;left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px;height:${h}px`;
    v.currentTime = 0;
    const p = v.play();
    if (p && p.catch) p.catch(() => { if (playback.get(v) === attempt) v.style.display = 'none'; });
    return true;
  } catch (e) { v.style.display = 'none'; return false; }
}

// Keep preloaded buffers. Late rejections belong to the play attempt that created them.
export function clearEffects() {
  for (const video of Object.values(pool)) {
    playback.delete(video);
    if (video.style.display !== 'block') continue;
    video.pause();
    video.style.display = 'none';
  }
  layer()?.replaceChildren();
}

/* ---------- small building blocks ---------- */
export function flash(color = '#fff', peak = 0.5, dur = 0.5) {
  const g = gsap();
  const n = el(`<div class="flash" style="background:${color}"></div>`);
  if (!g || !n) return n && n.remove();
  g.fromTo(n, { opacity: peak }, { opacity: 0, duration: dur, ease: 'power2.out', onComplete: done(n) });
}
export function shake(target, amt = 10, dur = 0.5) {
  const g = gsap();
  if (!g || !target) return;
  g.fromTo(target, { x: 0, y: 0 }, { keyframes: { x: [0, -amt, amt, -amt * 0.6, amt * 0.6, -amt * 0.3, 0], y: [0, amt * 0.5, -amt * 0.4, amt * 0.3, -amt * 0.2, 0, 0] }, duration: dur, ease: 'none' });
}
function ring(x, y, color, delay = 0, size = 300, w = 8) {
  const g = gsap();
  if (!g) return;
  const n = el(`<div class="ring" style="left:${x}px;top:${y}px;width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px;border:${w}px solid ${color};box-shadow:0 0 30px ${color}"></div>`);
  if (!n) return;
  g.fromTo(n, { scale: 0.12, opacity: 0.95 }, { scale: 1, opacity: 0, duration: 1.0, delay, ease: 'power2.out', onComplete: done(n) });
}
function popIcon(html, x, y, size, delay = 0, hold = 0.9) {
  const g = gsap();
  if (!g) return;
  const n = el(`<div class="pop" style="left:${x}px;top:${y}px;width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px">${html}</div>`);
  if (!n) return;
  g.fromTo(n, { scale: 0, opacity: 0, rotation: -25 }, { scale: 1, opacity: 1, rotation: 0, duration: 0.5, delay, ease: 'back.out(2.2)' });
  g.to(n, { scale: 1.25, opacity: 0, duration: 0.5, delay: delay + 0.5 + hold, ease: 'power2.in', onComplete: done(n) });
  return n;
}
function imgOrEmoji(key, emoji, variant = 'file') {
  const u = artUrl(key, variant);
  return u ? `<img src="${esc(u)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:contain">` : `<span style="font-size:${100}px;line-height:1">${emoji}</span>`;
}

/* ---------- deal bursts ---------- */
// BUY: gold coin shower.
export function coinShower(x, y) {
  const g = gsap();
  if (!g) return;
  playMotion('motion.buy', x, y, 720, 405);
  flash('#F5C451', 0.22, 0.6);
  // the coin pile is the BUY icon (not the gavel, which means BLOCKED); a money bag when the art is missing
  const sprite = artUrl('fx.coins', 'file');
  if (!sprite) popIcon(imgOrEmoji('fx.coins', '\u{1F4B0}', 'file'), x, y - 20, 170, 0, 0.8);
  if (sprite) {
    const n = el(`<img class="spr" src="${esc(sprite)}" style="left:${x - 160}px;top:${y - 160}px" alt="">`);
    if (n) g.timeline().fromTo(n, { scale: 0.3, opacity: 0, rotation: -10 }, { scale: 1.5, opacity: 1, rotation: 10, duration: 0.5, ease: 'back.out(1.6)' }).to(n, { opacity: 0, scale: 1.8, duration: 0.6, delay: 0.3, onComplete: done(n) });
  }
  for (let i = 0; i < 34; i++) {
    const n = el(`<div class="coin" style="left:${x}px;top:${y}px">\u{1FA99}</div>`);
    if (!n) continue;
    const ang = rand(-Math.PI * 0.95, -Math.PI * 0.05);
    const sp = rand(140, 360);
    g.fromTo(n, { x: 0, y: 0, scale: rand(0.6, 1.2), rotation: 0, opacity: 1 }, {
      x: Math.cos(ang) * sp, y: Math.sin(ang) * sp, rotation: rand(-540, 540), duration: 0.45, ease: 'power2.out',
    });
    g.to(n, { y: `+=${rand(320, 520)}`, x: `+=${rand(-60, 60)}`, opacity: 0, duration: rand(0.7, 1.1), delay: 0.45, ease: 'power2.in', onComplete: done(n) });
  }
}
// MERGE: the two tiles slide toward the meeting point (x, y), flash, and settle as one glowing pair. When the point is
// one of the tiles (tiles far apart), only the other tile flies there, drawn above the tiles it passes.
export function mergeFuse(a, b, x, y) {
  const g = gsap();
  if (!g) return;
  playMotion('motion.merge', x, y, 720, 405);
  [a, b].forEach((t) => {
    const n = t.el;
    if (!n) return;
    const mx = x - t.x;
    const my = y - t.y;
    if (Math.abs(mx) < 1 && Math.abs(my) < 1) { g.timeline().to(n, { scale: 1.18, duration: 0.6, ease: 'power3.in' }).to(n, { scale: 1, duration: 0.8, ease: 'elastic.out(1,0.5)' }, '+=0.15'); return; }
    const z = n.style.zIndex;
    n.style.zIndex = '3';
    g.timeline().to(n, { x: mx * 0.72, y: my * 0.72, scale: 1.12, duration: 0.55, ease: 'power3.in' })
      .to(n, { scale: 1.3, duration: 0.12, ease: 'power4.out' })
      .to(n, { x: 0, y: 0, scale: 1, duration: 0.8, ease: 'elastic.out(1,0.5)', onComplete: () => { n.style.zIndex = z; } }, '+=0.15');
  });
  const tile = a.el || b.el;
  if (!tile) return;
  g.to(tile, { duration: 0.62, onComplete: () => {
    flash('#2EE59D', 0.42, 0.7);
    ring(x, y, '#2EE59D', 0, 360, 10);
    ring(x, y, '#ffffff', 0.12, 260, 6);
    popIcon(imgOrEmoji('kind.merge', '\u{1F517}', 'file'), x, y, 180, 0, 0.7);
    for (let i = 0; i < 22; i++) spark(x, y, '#2EE59D');
  } });
}
// TEAM UP: handshake pulse rings.
export function handshake(x, y) {
  const g = gsap();
  if (!g) return;
  playMotion('motion.ally', x, y, 720, 405);
  for (let i = 0; i < 4; i++) ring(x, y, '#3BA7FF', i * 0.2, 340, 8);
  flash('#3BA7FF', 0.2, 0.8);
  popIcon(imgOrEmoji('kind.ally', '\u{1F91D}', 'file'), x, y, 190, 0, 0.9);
  for (let i = 0; i < 14; i++) spark(x, y, '#9fd4ff');
}
// BLOCKED: gavel slams down, screen shakes, red flash. o.tags: points (the two tiles) that each get a small BLOCKED
// tag; without it one big tag goes under the gavel.
export function gavelSlam(x, y, shakeTarget, o = {}) {
  const g = gsap();
  if (!g) return;
  playMotion('motion.blocked', x, y, 720, 405);
  const html = imgOrEmoji('risk.regulatory', '⚖️', 'file');
  const n = el(`<div class="gavel" style="left:${x}px;top:${y}px">${html}</div>`);
  if (!n) return;
  const impact = () => {
    flash('#FF1F3D', 0.5, 0.7);
    shake(shakeTarget, 16, 0.55);
    ring(x, y, '#FF4D5E', 0, 360, 12);
    ring(x, y, '#ffffff', 0.1, 240, 6);
    const spots = Array.isArray(o.tags) && o.tags.length ? o.tags.map((p) => ({ x: p.x, y: p.y + 20, cls: 'blocktag sm' })) : [{ x, y: y + 96, cls: 'blocktag' }];
    spots.forEach((p) => {
      const tag = el(`<div class="${p.cls}" style="left:${p.x}px;top:${p.y}px">BLOCKED</div>`);
      if (!tag) return;
      g.fromTo(tag, { scale: 3, opacity: 0, rotation: -14 }, { scale: 1, opacity: 1, rotation: -6, duration: 0.3, ease: 'power4.in' });
      g.to(tag, { opacity: 0, y: '-=20', duration: 0.5, delay: 1.8, onComplete: done(tag) });
    });
  };
  g.fromTo(n, { y: -420, rotation: -35, scale: 1.4, opacity: 0 },
    { y: -20, rotation: 0, scale: 1, opacity: 1, duration: 0.42, ease: 'power4.in', onComplete: impact });
  g.to(n, { opacity: 0, y: '+=30', duration: 0.5, delay: 1.9, onComplete: done(n) });
}
function spark(x, y, color) {
  const g = gsap();
  if (!g) return;
  const n = el(`<div class="spark" style="left:${x}px;top:${y}px;background:${color};box-shadow:0 0 12px ${color}"></div>`);
  if (!n) return;
  const a = rand(0, Math.PI * 2);
  const d = rand(60, 240);
  g.fromTo(n, { scale: rand(0.6, 1.6), opacity: 1 }, { x: Math.cos(a) * d, y: Math.sin(a) * d, scale: 0, opacity: 0, duration: rand(0.6, 1.1), ease: 'power2.out', onComplete: done(n) });
}
export function confetti(count = 70) {
  const g = gsap();
  if (!g) return;
  playMotion('motion.confetti', 640, 360, 1280, 720);
  const cols = ['#F5C451', '#FF4D5E', '#2EE59D', '#3BA7FF', '#8B5CF6', '#ffffff'];
  for (let i = 0; i < count; i++) {
    const x = rand(60, 1220);
    const n = el(`<div class="conf" style="left:${x}px;top:-30px;background:${cols[i % cols.length]};width:${rand(8, 16)}px;height:${rand(14, 26)}px"></div>`);
    if (!n) continue;
    g.fromTo(n, { y: -30, rotation: rand(0, 360), rotationX: 0 }, { y: 780, x: `+=${rand(-120, 120)}`, rotation: `+=${rand(360, 1000)}`, rotationX: rand(180, 720), duration: rand(1.8, 3.2), delay: rand(0, 0.9), ease: 'power1.in', onComplete: done(n) });
  }
}
// An orb flies from point a to point b along a curve (an offer on its way).
export function flyOrb(a, b, color = '#F5C451', dur = 0.9) {
  const g = gsap();
  if (!g) return;
  const n = el(`<div class="orb" style="background:${color};box-shadow:0 0 22px 6px ${color}"></div>`);
  if (!n) return;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const cx = mx - (dy / len) * 50;
  const cy = my + (dx / len) * 50;
  n.travel = 0;
  g.set(n, { x: a.x, y: a.y });
  g.to(n, {
    travel: 1, duration: dur, ease: 'power2.inOut',
    onUpdate: () => {
      const t = n.travel;
      const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x;
      const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y;
      g.set(n, { x, y, scale: 1 + Math.sin(t * Math.PI) * 0.9 });
      if (Math.random() < 0.5) trail(x, y, color);
    },
    onComplete: () => { done(n)(); ring(b.x, b.y, color, 0, 160, 5); },
  });
}
function trail(x, y, color) {
  const g = gsap();
  if (!g) return;
  const n = el(`<div class="trail" style="background:${color}"></div>`);
  if (!n) return;
  g.fromTo(n, { x, y, scale: 1, opacity: 0.8 }, { scale: 0, opacity: 0, duration: 0.5, onComplete: done(n) });
}
export function pulseAt(x, y, color = '#8B5CF6') { ring(x, y, color, 0, 220, 6); }
export { ring, popIcon, spark, hasArt };
