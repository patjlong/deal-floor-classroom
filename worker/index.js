// THE DEAL FLOOR: Worker entry (SPEC section 1).
//   /                      -> redirect to /play/
//   /present               -> redirect to /present/ (the presenter page)
//   POST /api/room         -> create a room: { ok, room, key }   (rate limited per IP)
//   /api/room/<CODE>/ws    -> WebSocket into the room's Durable Object   (?dev=<id>; the presenter sends its key
//                             as the subprotocol 'dfk.<key>' next to 'df'; ?key= still works for old pages and tools)
//   /api/room/<CODE>/msg   -> POST fallback: { dev, key?, msg }
//   /api/room/<CODE>/poll  -> long-poll fallback: ?dev=&v= (presenter key in the x-df-key header; ?key= still works)
//   /api/room/<CODE>/info  -> { ok, exists, phase }
// Everything else is a static file from the repo root (the ASSETS binding).
import { GameRoom } from './room.js';
import { Limiter } from './limiter.js';
import { MAX_BYTES, isCode, json, corsPreflight, randomCode, randomKey, sha256Hex } from './util.js';

export { GameRoom, Limiter };

const ACTIONS = new Set(['ws', 'msg', 'poll', 'info']);
const HOUR = 3600000;

async function createRoom(request, env) {
  const intros = new URL(request.url).searchParams.getAll('intro');
  if (intros.length > 1 || (intros.length && !['beverage', 'food-truck'].includes(intros[0]))) {
    return json({ ok: false, reason: 'Invalid intro.' }, 400);
  }
  const ip = env.LOCAL_HOST ? 'local' : request.headers.get('CF-Connecting-IP') || 'unknown';
  const max = Math.max(1, parseInt(env.ROOMS_PER_HOUR, 10) || 10);
  const gate = await env.LIMIT.get(env.LIMIT.idFromName('global')).hit(ip, max, HOUR);
  if (!gate.ok) {
    return json({ ok: false, reason: 'Too many new games. Try again in a while.', retryAfter: gate.retryAfter }, 429,
      { 'retry-after': String(gate.retryAfter) });
  }
  for (let i = 0; i < 8; i++) {
    const room = randomCode();
    const key = randomKey();
    const stub = env.ROOM.get(env.ROOM.idFromName(room));
    const made = await stub.init(room, await sha256Hex(key), intros[0] || null);
    if (made) return json({ ok: true, room, key });
  }
  return json({ ok: false, reason: 'Could not make a room. Try again.' }, 503);
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'OPTIONS' && path.startsWith('/api/')) return corsPreflight();

  if (path === '/') return Response.redirect(url.origin + '/play/' + url.search, 302);
  if (path === '/present') return Response.redirect(url.origin + '/present/' + url.search, 302);

  if (path === '/api/room') {
    if (request.method !== 'POST') return json({ ok: false, reason: 'Use POST.' }, 405, { allow: 'POST' });
    return createRoom(request, env);
  }
  if (path === '/api/health') return json({ ok: true });

  const m = /^\/api\/room\/([A-Za-z]{4})\/([a-z]+)$/.exec(path);
  if (m) {
    const code = m[1].toUpperCase();
    const action = m[2];
    if (!isCode(code) || !ACTIONS.has(action)) return json({ ok: false, reason: 'No such room.' }, 404);
    if (action === 'msg' && request.method !== 'POST') return json({ ok: false, reason: 'Use POST.' }, 405);
    // a message is a few hundred bytes: a body that says it is bigger never reaches the room (the room also
    // stops reading once a body without a length passes the cap)
    if (action === 'msg' && Number(request.headers.get('content-length')) > MAX_BYTES) {
      return json({ ok: false, reason: 'Too big.' }, 413);
    }
    if (action !== 'msg' && request.method !== 'GET') return json({ ok: false, reason: 'Use GET.' }, 405);
    // The room parses the same path itself; the code in it is upper-cased here so both agree.
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    return stub.fetch(request);
  }

  if (path.startsWith('/api/')) return json({ ok: false, reason: 'Not found.' }, 404);
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      return json({ ok: false, reason: 'Something went wrong. Try again.' }, 500);
    }
  },
};
