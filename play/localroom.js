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
    setInterval(() => {
      R.state = tick(R.state, Date.now());
      if (R.state.bots && R.state.bots.on) for (const m of botStep(R.state, Date.now(), makeRng(Date.now()))) R.state = handle(R.state, m, Date.now()).state;
      R.push();
    }, 400);
    window.__lr = {
      admin: (m) => R.run({ t: 'admin', ...m }),
      state: () => R.state,
      send: (m) => R.run(m),
    };
  }
  const sub = { dev, onState };
  R.subs.add(sub);
  setTimeout(() => {
    R.state = setConnected(R.state, dev, true, Date.now());
    onStatus && onStatus('up');
    R.push();
  }, 150);
  return {
    send: async (msg) => R.run({ ...msg, dev }),
    admin: async (msg) => R.run({ t: 'admin', ...msg }),
    close() { R.subs.delete(sub); R.state = setConnected(R.state, dev, false, Date.now()); R.push(); },
  };
}
export async function createRoom() { return { room: 'TEST', key: 'k' }; }
