// Local host for The Deal Floor. Serves the same Worker and Durable Objects in Miniflare.
// Defaults to loopback. Use --lan for a trusted network. Room data persists in --state.
import { statSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, join, extname, sep, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const REPO = resolve(arg('repo', resolve(dirname(fileURLToPath(import.meta.url)), '..')));
const PORT = Number(arg('port', '8787'));
const ASSETS = join(REPO, 'public');
const STATE = resolve(arg('state', join(REPO, '.local-state')));
const ROOMS_PER_HOUR = arg('rooms-per-hour', '30');
const LOCAL_ONLY = !process.argv.includes('--lan');
mkdirSync(STATE, { recursive: true });

// The lockfile pins the local runtime.
const req = createRequire(join(REPO, 'package.json'));
const { Miniflare, Response, convertV4MiniflareOptions } = await import(pathToFileURL(req.resolve('miniflare')).href);

// The generated public directory contains only browser assets.
const ALLOWED = ['present', 'play', 'shared', 'assets'];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webm': 'video/webm',
  '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });

async function serveStatic(request) {
  const url = new URL(request.url);
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return notFound(); }
  if (rel.includes('\0')) return notFound();
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !ALLOWED.includes(parts[0]) || parts.some((p) => p === '..' || p.startsWith('.'))) return notFound();
  let file = join(ASSETS, ...parts);
  if (!file.startsWith(ASSETS + sep)) return notFound();
  let st = null;
  try { st = statSync(file); } catch { st = null; }
  if (st && st.isDirectory()) {
    // a folder without its slash: redirect, so the page's relative links resolve (as Cloudflare does)
    if (!url.pathname.endsWith('/')) return new Response(null, { status: 307, headers: { location: url.pathname + '/' + url.search } });
    file = join(file, 'index.html');
    try { st = statSync(file); } catch { st = null; }
  }
  if (!st || !st.isFile()) return notFound();
  const ext = extname(file).toLowerCase();
  const long = parts[0] === 'assets' && ext !== '.json';
  const headers = {
    'content-type': TYPES[ext] || 'application/octet-stream',
    'content-length': String(st.size),
    'cache-control': long ? 'public, max-age=3600' : 'no-cache',
    'last-modified': st.mtime.toUTCString(),
  };
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  const body = await readFile(file);
  return new Response(body, { status: 200, headers });
}

// miniflare 5 takes { workers: [...] }; the converter accepts the classic single-worker options
const opts = {
  host: LOCAL_ONLY ? '127.0.0.1' : '0.0.0.0',
  port: PORT,
  // the Worker's whole module graph (entry first); paths are relative to REPO inside the Worker
  modulesRoot: REPO,
  modules: ['worker/index.js', 'worker/room.js', 'worker/limiter.js', 'worker/util.js', 'worker/botfill.js', 'shared/engine.js', 'shared/data.js']
    .map((f) => ({ type: 'ESModule', path: join(REPO, f) })),
  compatibilityDate: '2025-09-01',
  durableObjects: {
    ROOM: { className: 'GameRoom', useSQLite: true },
    LIMIT: { className: 'Limiter', useSQLite: true },
  },
  resourcePersistencePath: join(STATE, 'v3'),
  bindings: { ROOMS_PER_HOUR, LOCAL_HOST: '1' },
  serviceBindings: { ASSETS: serveStatic },
};
const mf = new Miniflare(typeof convertV4MiniflareOptions === 'function' ? convertV4MiniflareOptions(opts) : opts);
const url = await mf.ready;
console.log(`[${new Date().toISOString()}] The Deal Floor is up at ${url} (state ${STATE})`);

let stopping = false;
const stop = async (sig) => {
  if (stopping) return;
  stopping = true;
  console.log(`[${new Date().toISOString()}] ${sig}: stopping`);
  try { await mf.dispose(); } catch { /* ignore */ }
  process.exit(0);
};
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
