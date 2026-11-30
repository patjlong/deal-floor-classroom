import { createHash } from 'node:crypto';
import {
  constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { comparator } from './build-public-compare.mjs';

const require = createRequire(import.meta.url);
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const output = join(root, 'public');
const state = join(root, '.deal-floor-build');
const previous = join(state, 'previous-public');
const stage = join(state, 'next-public');
const nextReceipt = join(state, 'next.sha256');
const currentReceipt = join(state, 'current.sha256');
const previousReceipt = join(state, 'previous.sha256');
const discard = join(state, 'retired-public');
const trees = ['assets', 'play', 'present', 'shared'];
const stat = path => lstatSync(path, { throwIfNoEntry: false });

function directory(path) {
  if (!stat(path)?.isDirectory()) throw new Error('Expected a real directory: ' + path);
}

// An exclusive loopback bind serializes builders and is released by the OS on exit,
// including a killed process. A port collision delays/fails a build safely.
async function lockBuild() {
  const { dev, ino } = lstatSync(root, { bigint: true });
  const key = String(dev) + '/' + String(ino);
  const port = 49152 + createHash('sha256').update(key).digest().readUInt16BE() % 16384;
  const lock = createServer(socket => socket.destroy());
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await new Promise((resolve, reject) => {
        lock.once('error', reject);
        lock.listen({ host: '127.0.0.1', port, exclusive: true }, resolve);
      });
      lock.removeAllListeners('error');
      return lock;
    } catch (error) {
      lock.removeAllListeners('listening');
      if (error.code !== 'EADDRINUSE' || Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
}

function openState() {
  const marker = join(state, 'owner');
  const signature = 'Deal Floor public build v1\n';
  if (!stat(state)) {
    // Initialize separately so interruption cannot leave a half-initialized state.
    const init = mkdtempSync(join(root, '.deal-floor-build-init-'));
    writeFileSync(join(init, 'owner'), signature, { flag: 'wx' });
    renameSync(init, state);
  }
  directory(state);
  if (!stat(marker)?.isFile() || readFileSync(marker, 'utf8') !== signature) {
    throw new Error('Unrecognized build directory: ' + state);
  }
  if (stat(output)) directory(output);
  if (stat(previous)) directory(previous);
  for (const receipt of [currentReceipt, previousReceipt, nextReceipt]) {
    if (stat(receipt) && !stat(receipt).isFile()) throw new Error('Unexpected receipt: ' + receipt);
  }
  // The stage disappears at the successful publish rename. Finish recording it
  // on retry if the process exited between that rename and the receipt rename.
  if (stat(nextReceipt)) {
    if (!stat(stage) && stat(output)) renameSync(nextReceipt, currentReceipt);
    else rmSync(nextReceipt);
  }
  if (!stat(output) && stat(previous)) {
    // A missing published tree can only be restored from the rollback slot.
    // Keep that slot's receipt available if recovery itself is interrupted.
    if (stat(currentReceipt)) rmSync(currentReceipt);
    if (stat(previousReceipt)) copyFileSync(previousReceipt, currentReceipt, constants.COPYFILE_EXCL);
    renameSync(previous, output);
  }
  // Fixed transaction paths inside the verified private build state. A retired
  // tree gets here only after we prove it still matches its generated receipt.
  for (const scratch of [stage, discard]) {
    if (stat(scratch)) {
      directory(scratch);
      rmSync(scratch, { recursive: true });
    }
  }
}

function inventory(base, roots) {
  const dirs = new Set();
  const files = new Map();
  const other = [];
  function walk(relative) {
    const parent = join(base, relative);
    if (relative) dirs.add(relative);
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      const name = join(relative, entry.name);
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) files.set(name, join(base, name));
      else other.push(name);
    }
  }
  for (const name of roots) {
    directory(join(base, name));
    walk(name);
  }
  return { dirs, files, other };
}

function inputs() {
  const tree = inventory(root, trees);
  if (tree.other.length) throw new Error('Unsupported input: ' + tree.other[0]);
  tree.dirs.add(join('assets', 'vendor'));
  for (const [module, name] of [
    ['gsap/dist/gsap.min.js', 'gsap.min.js'], ['qrcodejs2/qrcode.min.js', 'qrcode.min.js'],
  ]) {
    const path = require.resolve(module);
    if (!stat(path)?.isFile()) throw new Error('Missing vendor file: ' + path);
    tree.files.set(join('assets', 'vendor', name), path);
  }
  return tree;
}

function matchingEngine(source) {
  const existing = inventory(output, ['']);
  if (existing.other.length || existing.dirs.size !== source.dirs.size ||
      existing.files.size !== source.files.size) return false;
  for (const dir of source.dirs) if (!existing.dirs.has(dir)) return false;
  const pairs = [];
  for (const [name, path] of source.files) {
    if (!existing.files.has(name)) return false;
    pairs.push([path, existing.files.get(name)]);
  }
  const compare = comparator(state);
  return compare.equal(pairs) && compare.name;
}

// A receipt covers paths, types and bytes, independently of directory order.
// Only changed builds need this ownership check. Legacy and edited snapshots
// have no matching receipt and are moved intact to a unique recovery folder.
function fingerprint({ dirs, files, other }) {
  if (other.length) return null;
  const hash = createHash('sha256');
  for (const dir of [...dirs].sort()) hash.update('D' + dir + '\0');
  for (const name of [...files.keys()].sort()) {
    hash.update('F' + name + '\0');
    hash.update(createHash('sha256').update(readFileSync(files.get(name))).digest());
  }
  return hash.digest('hex');
}

function retirePrevious() {
  if (!stat(previous)) return;
  const receipt = stat(previousReceipt) && readFileSync(previousReceipt, 'utf8');
  if (/^[0-9a-f]{64}$/.test(receipt) && receipt === fingerprint(inventory(previous, ['']))) {
    renameSync(previous, discard);
    rmSync(discard, { recursive: true });
  } else {
    const saved = mkdtempSync(join(state, 'preserved-'));
    renameSync(previous, join(saved, 'public'));
    console.log('Preserved unrecognized public tree in ' + saved);
  }
}

function build() {
  openState();
  const source = inputs();
  const engine = stat(output) && matchingEngine(source);
  if (engine) {
    console.log('public unchanged (' + engine + ')');
    return;
  }

  mkdirSync(stage);
  try {
    publish(source);
  } finally {
    if (stat(stage)) {
      if (stat(nextReceipt)) rmSync(nextReceipt);
      rmSync(stage, { recursive: true });
    }
  }
}

function publish(source) {
  for (const dir of source.dirs) mkdirSync(join(stage, dir), { recursive: true });
  for (const [name, path] of source.files) {
    copyFileSync(path, join(stage, name), constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
  }
  // Re-enumerate inputs so a vanished/renamed/edited input cannot silently
  // publish the earlier file list or a torn copy.
  const receipt = fingerprint(inventory(stage, ['']));
  if (!receipt || receipt !== fingerprint(inputs())) throw new Error('Inputs changed during build. Retry.');

  writeFileSync(nextReceipt, receipt, { flag: 'wx' });
  retirePrevious();
  // Replacing a file by rename avoids writing through a pre-existing hard link.
  const receiptCopy = join(state, 'previous-receipt.tmp');
  if (stat(receiptCopy)) rmSync(receiptCopy);
  writeFileSync(receiptCopy, stat(currentReceipt) ? readFileSync(currentReceipt) : 'unknown', { flag: 'wx' });
  renameSync(receiptCopy, previousReceipt);
  if (stat(output)) renameSync(output, previous);
  try {
    renameSync(stage, output);
  } catch (error) {
    if (!stat(output) && stat(previous)) renameSync(previous, output);
    throw error;
  }
  renameSync(nextReceipt, currentReceipt);
  console.log('public built (' + source.files.size + ' files)');
}

const lock = await lockBuild();
try {
  build();
} finally {
  lock.close();
}
