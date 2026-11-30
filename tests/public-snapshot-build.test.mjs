import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH');
const native = spawnSync('rustc', ['--version'], { env: { ...process.env, RUSTUP_AUTO_INSTALL: '0' } }).status === 0;
const npm = windows ? 'cmd.exe' : 'npm';
const npmArgs = args => windows ? ['/d', '/c', 'npm.cmd', ...args] : args;

function put(root, name, data) {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'deal-floor-build-test-'));
  t.after(() => rmSync(root, { recursive: true, maxRetries: 5 }));
  for (const name of ['tools/build-public.mjs', 'tools/build-public-compare.mjs', 'tools/public-compare.rs',
    'tools/launch.mjs', 'package.json', 'package-lock.json']) {
    put(root, name, readFileSync(join(repo, name)));
  }
  for (const name of ['assets/art/card', 'play/index.html', 'present/index.html', 'shared/client.js',
    'node_modules/gsap/dist/gsap.min.js', 'node_modules/qrcodejs2/qrcode.min.js', 'node_modules/miniflare/index.js']) {
    put(root, name, name);
  }
  return root;
}

function invoke(root, command, args, env = {}, ok = true) {
  const result = spawnSync(command, args, {
    cwd: root, env: { ...process.env, npm_config_offline: 'true', ...env }, encoding: 'utf8',
  });
  const log = result.stdout + result.stderr;
  assert.equal(result.status === 0, ok, result.error?.message || log);
  return log;
}
function build(root, env, ok = true) {
  return invoke(root, npm, npmArgs(['run', 'build']), env, ok);
}
function files(root, directory = '') {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const name = directory ? directory + '/' + entry.name : entry.name;
    return entry.isDirectory() ? files(root, name) : [name];
  }).sort();
}

for (const engine of ['node', 'rust']) {
  test('npm build snapshot and recovery with ' + engine, { skip: engine === 'rust' && !native }, t => {
    const root = fixture(t);
    const env = { DEAL_FLOOR_BUILD_ENGINE: 'auto', DEAL_FLOOR_RUSTC: 'rustc' };
    if (engine === 'node') {
      const systemDirs = process.env[pathKey].split(delimiter);
      const filtered = systemDirs.filter(dir => !existsSync(join(dir, windows ? 'rustc.exe' : 'rustc')));
      if (!windows) {
        // Homebrew and system packages can put node, npm and rustc together.
        const bin = join(root, 'node-only-bin');
        mkdirSync(bin);
        symlinkSync(process.execPath, join(bin, 'node'));
        symlinkSync(join(systemDirs.find(dir => existsSync(join(dir, 'npm'))), 'npm'), join(bin, 'npm'));
        filtered.unshift(bin);
      }
      env[pathKey] = filtered.join(delimiter);
      assert.equal(spawnSync('rustc', ['--version'], { cwd: root, env: { ...process.env, ...env } }).error?.code, 'ENOENT');
    }
    const state = join(root, '.deal-floor-build');
    const out = join(root, 'public');
    const expected = ['assets/art/card', 'assets/vendor/gsap.min.js', 'assets/vendor/qrcode.min.js',
      'play/index.html', 'present/index.html', 'shared/client.js'];
    assert.ok(build(root, env).includes('public built (6 files)'));
    assert.deepEqual(files(out), expected);
    for (const [dest, source] of [['gsap', 'gsap/dist/gsap'], ['qrcode', 'qrcodejs2/qrcode']]) {
      assert.deepEqual(readFileSync(join(out, 'assets/vendor', dest + '.min.js')),
        readFileSync(join(root, 'node_modules', source + '.min.js')));
    }
    const source = join(root, 'present/index.html');
    const published = join(out, 'present/index.html');
    const time = new Date('2020-01-01T12:00:00Z');
    utimesSync(source, time, time);
    utimesSync(published, time, time);
    assert.ok(build(root, env).includes('public unchanged (' + engine));
    assert.equal(statSync(published).mtimeMs, time.getTime());
    assert.equal(existsSync(join(state, 'previous-public')), false);

    const replacement = 'X'.repeat(statSync(source).size);
    writeFileSync(source, replacement);
    utimesSync(source, time, time);
    assert.ok(build(root, env).includes('public built'));
    assert.equal(readFileSync(published, 'utf8'), replacement);

    put(out, 'user/lesson.txt', 'preserve');
    renameSync(join(root, 'assets/art/card'), join(root, 'assets/art/new-card'));
    build(root, env);
    assert.deepEqual(files(out), expected.map(name => name === 'assets/art/card' ? 'assets/art/new-card' : name));
    assert.equal(readFileSync(join(state, 'previous-public/user/lesson.txt'), 'utf8'), 'preserve');

    const vendor = join(root, 'node_modules/qrcodejs2/qrcode.min.js');
    renameSync(vendor, vendor + '.absent');
    build(root, env, false);
    assert.equal(readFileSync(published, 'utf8'), replacement);
    renameSync(vendor + '.absent', vendor);

    // Inject interruptions in the disposable child only, through the same CLI.
    put(root, 'inject.mjs', [
      "import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';",
      "import { basename, join } from 'node:path';",
      "const copy = fs.copyFileSync, move = fs.renameSync;",
      "fs.copyFileSync = (...args) => { copy(...args); if (process.env.FAULT === 'partial-stage') process.exit(74); if (process.env.FAULT === 'input' && basename(args[0]) === 'new-card') move(args[0], join(process.cwd(), 'saved-card')); };",
      "fs.renameSync = (a,b) => { if (process.env.FAULT === 'publish' && basename(a) === 'next-public') throw Error('simulated rename failure');",
      "move(a,b); if (process.env.FAULT === 'exit' && basename(b) === 'previous-public') process.exit(74); };",
      "syncBuiltinESMExports();",
    ].join('\n'));
    put(root, 'present/index.html', 'next');
    for (const fault of ['partial-stage', 'input', 'publish', 'exit']) {
      invoke(root, process.execPath, ['--import', './inject.mjs', 'tools/build-public.mjs'], { ...env, FAULT: fault }, false);
      if (fault === 'input') renameSync(join(root, 'saved-card'), join(root, 'assets/art/new-card'));
      const last = fault === 'exit' ? join(state, 'previous-public/present/index.html') : published;
      assert.equal(readFileSync(last, 'utf8'), replacement);
    }
    build(root, env);
    assert.equal(readFileSync(published, 'utf8'), 'next');
    for (let edit = 0; edit < 5; edit++) {
      put(root, 'present/index.html', 'revision ' + edit);
      build(root, env);
    }
    const saved = readdirSync(state).filter(name => name.startsWith('preserved-'));
    assert.equal(saved.length, 1);
    assert.deepEqual(readdirSync(state, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => entry.name).sort(), [saved[0], 'previous-public'].sort());
    assert.equal(readFileSync(join(state, saved[0], 'public/user/lesson.txt'), 'utf8'), 'preserve');
    assert.equal(readFileSync(join(state, 'previous-public/present/index.html'), 'utf8'), 'revision 3');
    assert.equal(existsSync(join(state, 'next-public')), false);
    assert.equal(existsSync(join(state, 'retired-public')), false);
  });
}

test('restoring a displaced snapshot restores its receipt even with a pending publication', t => {
  const root = fixture(t);
  const env = { DEAL_FLOOR_BUILD_ENGINE: 'node' };
  const state = join(root, '.deal-floor-build');
  const original = readFileSync(join(root, 'present/index.html'));
  build(root, env);
  const originalReceipt = readFileSync(join(state, 'current.sha256'), 'utf8');
  put(root, 'present/index.html', 'revised lesson');
  build(root, env);
  // The candidate moved into place, but its receipt was still pending when
  // publication stopped. Move it aside to exercise recovery from the rollback.
  renameSync(join(state, 'current.sha256'), join(state, 'next.sha256'));
  put(state, 'current.sha256', originalReceipt);
  renameSync(join(root, 'public'), join(root, 'set-aside'));
  put(root, 'present/index.html', original);
  assert.match(build(root, env), /public unchanged/);
  assert.deepEqual(readFileSync(join(root, 'public/present/index.html')), original);
  assert.equal(readFileSync(join(state, 'current.sha256'), 'utf8'), originalReceipt);
  assert.equal(existsSync(join(state, 'next.sha256')), false);
});

test('concurrent builders publish one complete snapshot', async t => {
  const root = fixture(t);
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['tools/build-public.mjs'], {
      cwd: root, env: { ...process.env, DEAL_FLOOR_BUILD_ENGINE: 'node' },
    });
    let log = '';
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', data => { log += data; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(log) : reject(new Error(log)));
  });
  const logs = await Promise.all([run(), run(), run(), run()]);
  assert.equal(logs.filter(log => log.includes('public built')).length, 1);
  assert.equal(logs.filter(log => log.includes('public unchanged')).length, 3);
});

test('directory links cannot redirect build writes', t => {
  for (const name of ['public', '.deal-floor-build', 'assets/link']) {
    const root = fixture(t);
    const outside = mkdtempSync(join(tmpdir(), 'deal-floor-build-sentinel-'));
    t.after(() => rmSync(outside, { recursive: true }));
    put(outside, 'keep', 'untouched');
    symlinkSync(outside, join(root, name), windows ? 'junction' : 'dir');
    build(root, { DEAL_FLOOR_BUILD_ENGINE: 'node' }, false);
    assert.deepEqual(files(outside), ['keep']);
    assert.equal(readFileSync(join(outside, 'keep'), 'utf8'), 'untouched');
  }
});

test('a running fixture host stops serving a renamed asset', { timeout: 60_000 }, async t => {
  const root = fixture(t);
  const env = { DEAL_FLOOR_BUILD_ENGINE: 'node', NODE_PATH: join(repo, 'node_modules') };
  renameSync(join(root, 'node_modules/miniflare'), join(root, 'unused-stub'));
  for (const dir of ['worker', 'shared']) cpSync(join(repo, dir), join(root, dir), { recursive: true });
  put(root, 'assets/before.js', 'fixture bytes');
  build(root, env);
  // Deliver the host's graceful shutdown event on Windows too. TerminateProcess
  // would skip Miniflare disposal and race the fixture directory cleanup.
  put(root, 'fixture-host-stop.mjs', "process.stdin.once('end', () => process.emit('SIGTERM')); process.stdin.resume();");
  const host = spawn(process.execPath, ['--import', './fixture-host-stop.mjs',
    join(repo, 'host/mini-host.mjs'), '--repo', root, '--port', '0'], {
    cwd: root, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = once(host, 'exit');
  const lines = createInterface({ input: host.stdout });
  t.signal.addEventListener('abort', () => host.kill(), { once: true });
  try {
    let base;
    for await (const line of lines) {
      base = line.match(/ is up at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (base) break;
    }
    assert.ok(base, 'fixture host did not start');
    assert.equal((await fetch(base + '/assets/before.js')).status, 200);
    renameSync(join(root, 'assets/before.js'), join(root, 'assets/after.js'));
    build(root, env);
    assert.equal((await fetch(base + '/assets/before.js')).status, 404);
    const current = await fetch(base + '/assets/after.js');
    assert.equal(current.status, 200);
    assert.equal(await current.text(), 'fixture bytes');
  } finally {
    host.stdin.end();
    await exited;
    lines.close();
  }
});

test('launcher and npm start refresh before starting the host', t => {
  const root = fixture(t);
  const env = { DEAL_FLOOR_BUILD_ENGINE: 'node' };
  // Packages are fixture files. Stand in for ci on a new launch, then make
  // any unexpected reinstall on relaunch fail instead of contacting npm.
  const shim = 'shims/' + (windows ? 'npm.cmd' : 'npm');
  put(root, shim, windows ? '@echo off\r\nif not "%1"=="ci" exit /b 91\r\nexit /b 0\r\n' :
    '#!/bin/sh\n[ "$1" = ci ]\n');
  chmodSync(join(root, shim), 0o755);
  const launcherEnv = { ...env, [pathKey]: join(root, 'shims') + delimiter + process.env[pathKey] };
  put(root, 'host/mini-host.mjs', "import fs from 'node:fs'; console.log('host saw ' + fs.readFileSync('public/present/index.html', 'utf8'));");
  for (const [command, args, edit] of [
    [process.execPath, ['tools/launch.mjs', '--no-browser'], 'first'],
    [process.execPath, ['tools/launch.mjs', '--no-browser'], 'after pull'],
    [npm, npmArgs(['start']), 'npm start'],
  ]) {
    put(root, 'present/index.html', edit);
    const log = invoke(root, command, args, command === npm ? env : launcherEnv);
    assert.ok(log.includes('host saw ' + edit), log);
    if (edit === 'first') {
      assert.equal(readFileSync(join(root, 'node_modules/.classroom-launch-lock'), 'utf8'),
        createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex'));
      writeFileSync(join(root, shim), windows ? '@exit /b 92\r\n' : '#!/bin/sh\nexit 92\n');
    }
  }
  renameSync(join(root, 'present'), join(root, 'missing-present'));
  for (const [command, args] of [[process.execPath, ['tools/launch.mjs', '--no-browser']], [npm, npmArgs(['start'])]]) {
    assert.ok(!invoke(root, command, args, command === npm ? env : launcherEnv, false).includes('host saw'));
  }
});
