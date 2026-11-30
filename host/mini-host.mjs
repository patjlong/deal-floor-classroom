// Local host for The Deal Floor. Serves the same Worker and Durable Objects in Miniflare.
// Defaults to loopback. Use --lan for a trusted network. Room data persists in --state.
import { statSync, mkdirSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { resolve, join, extname, sep, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const REPO = realpathSync.native(resolve(arg('repo', resolve(dirname(fileURLToPath(import.meta.url)), '..'))));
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

function matchesETag(value, tag) {
  // Commas are legal inside an opaque tag.
  if (!value) return false;
  if (value.trim() === '*') return true;
  for (const match of value.matchAll(/(?:^|,)[ \t]*(?:W\/)?("[^"]*")[ \t]*(?=,|$)/g)) {
    if (match[1] === tag.slice(2)) return true;
  }
  return false;
}

function staticStat(file) {
  try {
    if (relative(file, realpathSync.native(file)) !== '') return null;
    return statSync(file);
  } catch {
    return null;
  }
}

function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  const [, first, last] = match;
  const start = first ? BigInt(first) : size - BigInt(last);
  const end = first && last ? BigInt(last) : size - 1n;
  if (first && last && end < start) return null;
  if (size === 0n || start >= size) return false;
  return {
    start: Number(start < 0n ? 0n : start),
    end: Number(end >= size ? size - 1n : end),
  };
}

async function serveStatic(request) {
  const url = new URL(request.url);
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return notFound(); }
  if (rel.includes('\0') || rel.includes('\\')) return notFound();
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !ALLOWED.includes(parts[0]) || parts.some((p) => p === '..' || p.startsWith('.'))) return notFound();
  let file = join(ASSETS, ...parts);
  if (!file.startsWith(ASSETS + sep)) return notFound();
  let st = staticStat(file);
  if (st && st.isDirectory()) {
    // a folder without its slash: redirect, so the page's relative links resolve (as Cloudflare does)
    if (!url.pathname.endsWith('/')) {
      const location = '/' + parts.map(encodeURIComponent).join('/') + '/' + url.search;
      return new Response(null, { status: 307, headers: { location } });
    }
    file = join(file, 'index.html');
    st = staticStat(file);
  }
  if (!st || !st.isFile()) return notFound();
  // Stat and read the same open file so a rename cannot pair old metadata with new bytes.
  const handle = await open(file, 'r').catch((error) => {
    if (!['ENOENT', 'ENOTDIR', 'EISDIR', 'EPERM', 'EACCES'].includes(error.code)) throw error;
    return null;
  });
  if (!handle) return notFound();
  let streaming = false;
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) return notFound();
    const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
    const media = type.startsWith('video/') || type.startsWith('audio/');
    const identity = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, info.birthtimeNs].join(':');
    const tag = `W/"${createHash('sha256').update(identity).digest('base64url')}"`;
    const headers = {
      'content-type': type,
      'cache-control': 'no-cache',
      'last-modified': new Date(Math.min(Number(info.mtimeMs), Date.now())).toUTCString(),
      etag: tag,
    };
    if (media) headers['accept-ranges'] = 'bytes';

    // A deployment can preserve mtime, and HTTP dates lose sub-second precision.
    // Use the entity tag for revalidation even when Last-Modified is available.
    const retrieval = request.method === 'GET' || request.method === 'HEAD';
    // If-Match requires strong comparison; only the existence wildcard can pass.
    const ifMatch = request.headers.get('if-match');
    if (ifMatch !== null && ifMatch.trim() !== '*') {
      return new Response(null, { status: 412, headers });
    }
    if (matchesETag(request.headers.get('if-none-match'), tag)) {
      return new Response(null, { status: retrieval ? 304 : 412, headers });
    }

    // Neither of our validators is strong enough for If-Range.
    const range = media && request.method === 'GET' && !request.headers.has('if-range')
      ? byteRange(request.headers.get('range'), info.size)
      : null;
    if (range === false) {
      headers['content-range'] = `bytes */${info.size}`;
      return new Response(null, { status: 416, headers });
    }
    if (range) headers['content-range'] = `bytes ${range.start}-${range.end}/${info.size}`;
    headers['content-length'] = String(range ? range.end - range.start + 1 : info.size);
    if (request.method === 'HEAD' || info.size === 0n) return new Response(null, { headers });

    const stream = handle.createReadStream(range ?? { start: 0, end: Number(info.size - 1n) });
    const response = new Response(Readable.toWeb(stream, {
      strategy: { highWaterMark: stream.readableHighWaterMark, size: (chunk) => chunk.byteLength },
    }), { status: range ? 206 : 200, headers });
    streaming = true;
    return response;
  } finally {
    if (!streaming) await handle.close();
  }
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
