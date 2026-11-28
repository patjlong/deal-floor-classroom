// Small helpers shared by the Worker and the room. No dependencies.

// Room codes: 4 letters, none that look alike (no I, L, O, S).
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRTUVWXYZ';

export function randomCode() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  let out = '';
  for (const n of b) out += CODE_ALPHABET[n % CODE_ALPHABET.length];
  return out;
}

// 128-bit admin token as 32 hex characters.
export function randomKey() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf), (n) => n.toString(16).padStart(2, '0')).join('');
}

// Constant-time check of an admin key against the stored SHA-256 hex digest.
// Both sides are hashed first, so the loop always runs over 64 equal-length characters.
export async function keyMatches(key, storedHash) {
  if (typeof key !== 'string' || key.length === 0 || key.length > 256 || typeof storedHash !== 'string') return false;
  const h = await sha256Hex(key);
  if (h.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < h.length; i++) diff |= h.charCodeAt(i) ^ storedHash.charCodeAt(i);
  return diff === 0;
}

export const isCode = (c) => typeof c === 'string' && /^[A-Z]{4}$/.test(c);
// Device ids are plain tokens. 'bot-' is reserved for the engine's bots, and names every object has are out.
export const isDev = (d) => typeof d === 'string' && /^[\w.:-]{1,64}$/.test(d) && !d.startsWith('bot-') && !(d in Object.prototype);

export const MAX_BYTES = 8192;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-df-key',
  'access-control-max-age': '86400',
};

export function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS, ...extra },
  });
}

export const corsPreflight = () => new Response(null, { status: 204, headers: CORS });
