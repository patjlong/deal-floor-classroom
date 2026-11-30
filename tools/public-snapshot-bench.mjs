// Run from the Deal Floor checkout. All outputs and compile caches stay in temp.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
if (!process.argv[2]) throw new Error('Usage: node tools/public-snapshot-bench.mjs <original-build-commit>');
const baseline = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', process.argv[2] + '^{commit}'],
  { cwd: repo, encoding: 'utf8' }).trim();
const temp = mkdtempSync(join(tmpdir(), 'deal-floor-public-bench-'));
const archive = join(temp, 'inputs.tar');
execFileSync('git', ['archive', '-o', archive, baseline, 'assets', 'play', 'present', 'shared',
  'tools/build-public.mjs', 'package.json'], { cwd: repo });
const engines = ['original', 'node', 'rust'];
const roots = {};
const samples = {};
console.log('Disposable benchmark:', temp);

for (const engine of engines) {
  const root = roots[engine] = join(temp, engine);
  mkdirSync(root);
  execFileSync('tar', ['-xf', archive, '-C', root]);
  if (engine !== 'original') {
    for (const name of ['build-public.mjs', 'build-public-compare.mjs', 'public-compare.rs']) {
      copyFileSync(join(repo, 'tools', name), join(root, 'tools', name));
    }
  }
  for (const name of ['gsap/dist/gsap.min.js', 'qrcodejs2/qrcode.min.js']) {
    const dest = join(root, 'node_modules', name);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(require.resolve(name), dest);
  }
  samples[engine] = { first: [], firstRebuild: [], clean: [], afterClean: [], unchanged: [] };
}

// Include the shell/npm/node startup, traversal, comparison, staging, verification,
// receipt, and first Rust compile. Fixture extraction/renames are outside timings.
function measure(engine, kind) {
  const windows = process.platform === 'win32';
  const command = windows ? 'cmd.exe' : 'npm';
  const args = windows ? ['/d', '/c', 'npm.cmd', 'run', 'build'] : ['run', 'build'];
  const start = performance.now();
  const log = execFileSync(command, args, { cwd: roots[engine], encoding: 'utf8',
    env: { ...process.env, npm_config_offline: 'true', DEAL_FLOOR_BUILD_ENGINE: 'auto',
      DEAL_FLOOR_RUSTC: engine === 'node' ? join(temp, 'no-rustc') : 'rustc' } });
  samples[engine][kind].push(Math.round(performance.now() - start));
  if (engine !== 'original' && ['firstRebuild', 'afterClean', 'unchanged'].includes(kind) &&
      !log.includes('public unchanged (' + engine + ')')) throw Error('Unexpected backend: ' + log);
}
for (const engine of engines) {
  measure(engine, 'first');
  measure(engine, 'firstRebuild');
}
for (let i = 0; i < 7; i++) {
  for (let j = 0; j < engines.length; j++) {
    const engine = engines[(i + j) % engines.length];
    // Simulate an empty output with a warm compiler cache.
    rmSync(join(roots[engine], 'public'), { recursive: true });
    measure(engine, 'clean');
    measure(engine, 'afterClean');
  }
}
// Steady relaunches read the same published tree across all seven builds.
for (let i = 0; i < 7; i++) {
  for (let j = 0; j < engines.length; j++) measure(engines[(i + j) % engines.length], 'unchanged');
}
console.log(JSON.stringify(samples, null, 2));
const entries = engine => readdirSync(join(roots[engine], 'public'), { recursive: true }).sort();
const expected = entries('original');
for (const engine of ['node', 'rust']) assert.deepEqual(entries(engine), expected);
const original = join(roots.original, 'public');
const files = readdirSync(original, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
let bytes = 0;
for (const entry of files) {
  const name = relative(original, join(entry.parentPath, entry.name));
  const contents = readFileSync(join(original, name));
  bytes += contents.length;
  for (const engine of ['node', 'rust']) assert.deepEqual(readFileSync(join(roots[engine], 'public', name)), contents);
}
console.log('Verified all three outputs:', files.length, 'files,', bytes, 'bytes.');
rmSync(temp, { recursive: true });
