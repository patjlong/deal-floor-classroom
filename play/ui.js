// THE DEAL FLOOR phone: tiny UI helpers (DOM builder, haptics, storage, confetti, count-up).

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'onclick') el.addEventListener('click', v);
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  getJSON(k, d) { try { const t = localStorage.getItem(k); return t ? JSON.parse(t) : d; } catch (e) { return d; } },
  setJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
};

// Haptics: guarded. iPhone Safari has no vibrate, so the animation carries the moment there.
export function buzz(pattern) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    // Chrome blocks (and logs) vibrate before the first tap on the page.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate(pattern);
  } catch (e) { /* ignore */ }
}
export const HAP = {
  tap: 12,
  pick: [14, 30, 14],
  popup: [30, 50, 30],
  offer: [70, 60, 70, 60, 140],
  vote: 18,
  deal: [20, 40, 20, 40, 20, 40, 160],
  win: [30, 40, 30, 40, 200],
  meh: [40, 60, 40],
  fail: [200, 80, 90],
  eyes: [40, 80, 40, 80, 40],
  error: [60, 40, 60],
};

export function reducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
}

// Count a number up inside an element. Calls onDone at the end.
export function countUp(el, to, ms, fmt) {
  const f = fmt || ((n) => String(n));
  if (reducedMotion() || !Number.isFinite(to)) { el.textContent = f(to); return; }
  const t0 = performance.now();
  const from = 0;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = f(Math.round(from + (to - from) * e));
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
    else el.textContent = f(to);
  };
  requestAnimationFrame(step);
}

const CONF_COLORS = ['#F5C451', '#FF4D5E', '#2EE59D', '#3BA7FF', '#8B5CF6', '#ffffff'];
// Where each piece sits in the 512 x 512 fx.confetti sprite: [x, y, w, h]. A piece is a box showing that window of the
// sprite, so the image file itself is used as it is.
const SPRITE = 512;
const PIECES = [[212, 20, 58, 60], [96, 62, 60, 78], [292, 44, 96, 88], [206, 112, 50, 44], [388, 104, 48, 54], [86, 154, 56, 36],
  [318, 166, 58, 48], [24, 174, 40, 26], [428, 176, 54, 40], [28, 214, 90, 58], [152, 232, 42, 46], [366, 238, 80, 70],
  [452, 278, 38, 32], [22, 298, 44, 26], [78, 324, 40, 30], [324, 336, 48, 40], [418, 336, 50, 44], [76, 356, 66, 64],
  [198, 364, 34, 40], [398, 396, 46, 38], [118, 416, 38, 34], [156, 426, 76, 62], [292, 394, 82, 60], [254, 450, 40, 42]];
// Confetti: drops N pieces into `host`, removed by themselves. With `opts.sprite` (a loaded fx.confetti URL) the
// pieces are cut from that art; without it they are plain CSS shapes.
export function confetti(host, n, opts) {
  if (reducedMotion()) return;
  const o = opts || {};
  const layer = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  const count = Math.min(60, n || 36);
  for (let i = 0; i < count; i++) {
    const p = h('i', o.sprite ? { class: 'sp' } : {});
    const dx = (Math.random() - 0.5) * (o.spread || 260);
    let look;
    if (o.sprite) {
      const [x, y, w, ht] = PIECES[i % PIECES.length];
      const k = 0.42 + Math.random() * 0.18;   // css px per sprite px: pieces about 10 to 50 px
      const px = (v) => (v * k).toFixed(1) + 'px';
      look = 'width:' + px(w) + ';height:' + px(ht) + ';background-image:url("' + o.sprite + '");background-size:' + px(SPRITE) + ' ' + px(SPRITE) +
        ';background-position:-' + px(x) + ' -' + px(y) + ';';
    } else {
      look = 'background:' + CONF_COLORS[i % CONF_COLORS.length] + ';' + (i % 3 === 0 ? 'border-radius:50%;' : '');
    }
    p.style.cssText = '--x:' + (Math.random() * 100).toFixed(1) + '%;--dx:' + dx.toFixed(0) + 'px;--r:' + (Math.random() * 720 - 360).toFixed(0) +
      'deg;--d:' + (1.6 + Math.random() * 1.6).toFixed(2) + 's;--w:' + (0.0 + Math.random() * 0.7).toFixed(2) + 's;' + look;
    layer.append(p);
  }
  host.append(layer);
  setTimeout(() => layer.remove(), 4200);
}

export function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

// Server clock skew (ms): serverNow - localNow. Updated by play.js on every view.
export const clock = { skew: 0 };
export const serverNow = () => Date.now() + clock.skew;
export function fmtTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
