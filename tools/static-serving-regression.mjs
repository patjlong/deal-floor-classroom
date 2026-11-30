import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const fixture = await mkdtemp(join(tmpdir(), 'deal-floor-static-'));
const assets = join(fixture, 'public', 'assets');
const clip = await readFile(join(repo, 'present', 'fizz-pour.mp4'));
const mutable = join(assets, 'mutable.js');
const timestamp = new Date('2025-01-01T00:00:00Z');
await mkdir(assets, { recursive: true });
await mkdir(join(fixture, 'public', 'play'));
await mkdir(join(assets, 'class materials'));
await Promise.all([
  cp(join(repo, 'worker'), join(fixture, 'worker'), { recursive: true }),
  cp(join(repo, 'shared'), join(fixture, 'shared'), { recursive: true }),
  writeFile(join(fixture, 'package.json'), '{"type":"module"}'),
  writeFile(join(assets, 'fizz-pour.mp4'), clip),
  writeFile(join(assets, 'empty.mp4'), ''),
  writeFile(join(fixture, 'public', 'play', 'index.html'), '<p>fixture</p>'),
  writeFile(mutable, 'old bytes'),
]);
await utimes(mutable, timestamp, timestamp);

const child = spawn(process.execPath, [
  join(repo, 'host', 'mini-host.mjs'), '--repo', fixture, '--port', '0',
], { env: { ...process.env, NODE_PATH: join(repo, 'node_modules') }, stdio: ['ignore', 'pipe', 'inherit'] });
const exited = once(child, 'exit');
const lines = createInterface({ input: child.stdout });
try {
  let base;
  for await (const line of lines) {
    base = line.match(/ is up at (http:\/\/\S+)/)?.[1];
    if (base) break;
  }
  assert.ok(base, 'fixture host did not start');
  const request = async (path, headers = {}, method = 'GET') => {
    const response = await fetch(new URL(path, base), { method, headers, redirect: 'manual' });
    return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
  };

  const asset = '/assets/mutable.js';
  const first = await request(asset);
  assert.equal(first.status, 200);
  assert.equal(first.body.toString(), 'old bytes');
  assert.equal(first.headers.get('cache-control'), 'no-cache');
  const tag = first.headers.get('etag');
  assert.ok(tag);
  assert.equal((await request(asset, { 'If-None-Match': tag.replace(/^W\//, 'w/') })).status, 200);
  assert.equal((await request(asset, { 'If-None-Match': 'invalid' + tag.slice(2) })).status, 200);
  assert.equal((await request(asset, { 'If-Match': tag })).status, 412);
  assert.equal((await request(asset, { 'If-Match': '*' })).status, 200);
  for (const method of ['GET', 'HEAD']) {
    const cached = await request(asset, { 'If-None-Match': `"unrelated,tag", ${tag.replace(/^W\//, '')}` }, method);
    assert.equal(cached.status, 304);
    assert.equal(cached.headers.get('etag'), tag);
    assert.equal(cached.headers.get('cache-control'), 'no-cache');
    assert.equal(cached.body.length, 0);
  }
  const replacement = join(dirname(mutable), 'replacement.js');
  await writeFile(replacement, 'new bytes');
  await utimes(replacement, timestamp, timestamp);
  await rename(replacement, mutable);
  const changed = await request(asset, {
    'If-None-Match': tag,
    'If-Modified-Since': first.headers.get('last-modified'),
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get('last-modified'), first.headers.get('last-modified'));
  assert.notEqual(changed.headers.get('etag'), tag);
  assert.equal(changed.body.toString(), 'new bytes');
  assert.equal((await request(asset, { 'If-Modified-Since': first.headers.get('last-modified') })).status, 200);

  const video = '/assets/fizz-pour.mp4';
  const full = await request(video);
  assert.equal(full.status, 200);
  assert.deepEqual(full.body, clip);
  assert.equal(full.headers.get('content-length'), String(clip.length));
  const range = { Range: 'bytes=0-1023' };
  for (let replay = 0; replay < 2; replay++) {
    const part = await request(video, range);
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-1023/${clip.length}`);
    assert.equal(part.headers.get('content-length'), '1024');
    assert.equal(part.headers.get('content-type'), 'video/mp4');
    assert.equal(part.headers.get('etag'), full.headers.get('etag'));
    assert.deepEqual(part.body, clip.subarray(0, 1024));
  }
  assert.deepEqual((await request(video, { Range: 'bytes=-8' })).body, clip.subarray(-8));
  assert.deepEqual((await request(video, { Range: `bytes=${clip.length - 8}-` })).body, clip.subarray(-8));
  const invalid = await request(video, { Range: `bytes=${clip.length}-` });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), `bytes */${clip.length}`);
  for (const headers of [{ ...range, 'If-Range': full.headers.get('etag') }, { Range: 'bytes=0-1,3-4' }]) {
    assert.equal((await request(video, headers)).body.length, clip.length);
  }
  const head = await request(video, range, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(clip.length));
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(head.body.length, 0);
  assert.equal((await request(video, { ...range, 'If-None-Match': '*' })).status, 304);
  assert.equal((await request('/play?fixture=1')).headers.get('location'), '/play/?fixture=1');
  assert.equal((await request('/assets/class%20materials?mode=1')).headers.get('location'), '/assets/class%20materials/?mode=1');
  assert.equal((await request('/assets/empty.mp4')).body.length, 0);
  assert.equal((await request('/assets/empty.mp4', range)).status, 416);
  assert.equal((await request('/play/')).body.toString(), '<p>fixture</p>');
  assert.equal((await request('/assets/missing', { 'If-None-Match': '*' })).status, 404);
  console.log(`Fixture passed. Clip: ${full.body.length} bytes full, 1024 per range, 0 on 304.`);
} finally {
  child.kill();
  await exited;
  lines.close();
  await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
}
