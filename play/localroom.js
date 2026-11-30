// THE DEAL FLOOR phone: in-page practice room (?mock=1&r=ABCD). Same shape as shared/client.js, but the real
// engine runs inside this page, so the whole phone flow can be tried with no server (testing aid only).
// window.__lr.admin({op, ...}) plays the presenter. State is kept in localStorage so a reload keeps the game.
import * as DATA from '../shared/data.js';
import { createGame, handle, tick, setConnected, viewFor, botStep, makeRng } from '../shared/engine.js';

export function getDeviceId() {
  try {
    let d = localStorage.getItem('df-dev');
    if (!d) { d = 'p-' + Math.random().toString(36).slice(2, 10); localStorage.setItem('df-dev', d); }
    return d;
  } catch (e) { return 'p-local'; }
}

const rooms = {};

export function connect({ room, dev, onState, onStatus }) {
  const key = 'df-mock-' + room;
  let R = rooms[room];
  if (!R) {
    let state = null;
    try { const t = localStorage.getItem(key); if (t) state = JSON.parse(t); } catch (e) { state = null; }
    if (!state) state = createGame(DATA);
    R = rooms[room] = { state, subs: new Set(), last: new Map() };
    const save = () => { try { localStorage.setItem(key, JSON.stringify(R.state)); } catch (e) { /* ignore */ } };
    R.push = () => {
      save();
      for (const s of R.subs) {
        const v = viewFor(R.state, s.dev, Date.now());
        const sig = JSON.stringify({ ...v, now: 0 });
        if (R.last.get(s) !== sig) { R.last.set(s, sig); s.onState(v, v.seq); }
      }
    };
    R.run = (msg) => {
      const r = handle(R.state, msg, Date.now());
      R.state = r.state; R.push();
      return { ok: r.ok !== false, reason: r.reason, code: r.code };
    };
    R.advance = () => {
      R.state = tick(R.state, Date.now());
      if (R.state.bots && R.state.bots.on) for (const m of botStep(R.state, Date.now(), makeRng(Date.now()))) R.state = handle(R.state, m, Date.now()).state;
      R.push();
    };
  }
  const sub = { dev, onState };
  R.subs.add(sub);
  if (R.timer == null) R.timer = setInterval(R.advance, 400);
  const run = (msg) => R.subs.has(sub) ? R.run(msg) : { ok: false, reason: 'Connection closed.' };
  window.__lr = {
    admin: (m) => run({ t: 'admin', ...m }),
    state: () => R.state,
    send: run,
  };
  const start = setTimeout(() => {
    R.state = setConnected(R.state, dev, true, Date.now());
    onStatus && onStatus('up');
    R.push();
  }, 150);
  return {
    send: async (msg) => run({ ...msg, dev }),
    admin: async (msg) => run({ t: 'admin', ...msg }),
    close() {
      clearTimeout(start);
      if (!R.subs.delete(sub)) return;
      R.last.delete(sub);
      if (!R.subs.size) {
        clearInterval(R.timer);
        R.timer = null;
      }
      if ([...R.subs].some((s) => s.dev === dev)) return;
      R.state = setConnected(R.state, dev, false, Date.now());
      R.push();
    },
  };
}
export async function createRoom() { return { room: 'TEST', key: 'k' }; }
