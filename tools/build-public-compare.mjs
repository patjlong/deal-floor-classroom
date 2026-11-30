import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('./public-compare.rs', import.meta.url));
const nodeCompare = {
  name: 'node',
  equal(pairs) {
    return pairs.every(([a, b]) => readFileSync(a).equals(readFileSync(b)));
  },
};

export function comparator(state) {
  if (process.env.DEAL_FLOOR_BUILD_ENGINE === 'node') return nodeCompare;
  const flags = ['--edition=2021', '-C', 'opt-level=2', '-C', 'strip=symbols'];
  const digest = createHash('sha256').update(flags.join('\0')).update(readFileSync(source)).digest('hex').slice(0, 24);
  const exe = process.platform === 'win32' ? '.exe' : '';
  const binary = join(state, ['compare', process.platform, process.arch, digest].join('-') + exe);
  const cached = lstatSync(binary, { throwIfNoEntry: false });
  if (!cached) {
    const compiler = process.env.DEAL_FLOOR_RUSTC || 'rustc';
    const options = { encoding: 'utf8', env: { ...process.env, RUSTUP_AUTO_INSTALL: '0' } };
    // Probe before creating a temp directory on machines without Rust.
    if (spawnSync(compiler, ['--version'], options).status !== 0) return nodeCompare;
    const temp = mkdtempSync(join(state, 'compile-'));
    const built = join(temp, 'compare' + exe);
    try {
      const result = spawnSync(compiler, [...flags, source, '-o', built], options);
      if (result.status !== 0) {
        console.warn('Using Node for asset comparison. rustc:', result.error?.message || result.stderr?.trim());
        return nodeCompare;
      }
      renameSync(built, binary);
    } finally {
      rmSync(temp, { recursive: true });
    }
  } else if (!cached.isFile()) {
    throw new Error('Unexpected native comparator cache entry: ' + binary);
  }

  return {
    name: 'rust',
    equal(pairs) {
      const input = pairs.flat().join('\0') + (pairs.length ? '\0' : '');
      const result = spawnSync(binary, [], { input, encoding: 'utf8' });
      if (result.status === 0) return true;
      if (result.status === 3) return false;
      // A cached executable may be unusable after moving the checkout.
      if (result.error) {
        this.name = 'node';
        return nodeCompare.equal(pairs);
      }
      throw new Error(result.stderr || 'Native asset comparison interrupted');
    },
  };
}
