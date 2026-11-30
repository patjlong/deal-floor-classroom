import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const app = { name: 'The Deal Floor', host: 'host/mini-host.mjs', port: 8787, dependencies: ['miniflare', 'gsap/dist/gsap.min.js', 'qrcodejs2/qrcode.min.js'] };
const root = new URL('../', import.meta.url);
const cwd = fileURLToPath(root);
const windows = process.platform === 'win32';
const require = createRequire(new URL('package.json', root));
const args = process.argv.slice(2);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error('Install Node.js 22.12 or newer from https://nodejs.org/en/download and reopen this window.');
  process.exit(1);
}

const options = new Set();
let port = app.port;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--port') {
    const value = args[++i];
    if (!/^\d{1,5}$/.test(value ?? '') || Number(value) > 65535) {
      console.error('Use --port followed by a port number from 0 to 65535.');
      process.exit(1);
    }
    port = Number(value);
  } else if (arg === '--lan' || arg === '--no-browser') {
    options.add(arg);
  } else {
    console.error('Usage: node tools/launch.mjs [--lan] [--port PORT] [--no-browser]');
    process.exit(1);
  }
}

const lock = readFileSync(new URL('package-lock.json', root));
const fingerprint = createHash('sha256').update(lock).digest('hex');
const stamp = new URL('node_modules/.classroom-launch-lock', root);
function dependenciesReady() {
  try {
    if (readFileSync(stamp, 'utf8') !== fingerprint) return false;
    for (const dependency of app.dependencies) require.resolve(dependency);
    return true;
  } catch {
    return false;
  }
}

if (!dependenciesReady()) {
  console.log(`Preparing ${app.name}. The first launch downloads the npm dependencies.`);
  const result = spawnSync(windows ? 'npm.cmd' : 'npm', ['ci', '--no-fund'], { cwd, stdio: 'inherit', shell: windows });
  if (result.error || result.status !== 0) {
    console.error('Setup failed. Check your internet connection and verify that npm --version runs.');
    process.exit(result.status || 1);
  }
  writeFileSync(stamp, fingerprint);
}

// Also runs after a pull with an unchanged package lock.
await import('./build-public.mjs');

const lan = options.has('--lan');
const hostArgs = [app.host, '--port', String(port)];
if (lan) hostArgs.push('--lan');
const child = spawn(process.execPath, hostArgs, { cwd, stdio: ['inherit', 'pipe', 'inherit'] });
child.on('error', error => {
  console.error('Could not start the game:', error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 0 : 1); });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { if (child.exitCode === null) child.kill(signal); });
}

function openBrowser(url) {
  const command = windows ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const argumentsList = windows ? ['url.dll,FileProtocolHandler', url] : [url];
  const opener = spawn(command, argumentsList, { detached: true, stdio: 'ignore', windowsHide: true });
  opener.on('error', () => console.log('Open the presenter URL above in your browser.'));
  opener.unref();
}

let started = false;
let output = '';
child.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  if (started) return;
  output = (output + chunk).slice(-4096);
  const bound = output.match(/(?:127\.0\.0\.1|0\.0\.0\.0|localhost):(\d+)/)?.[1];
  if (!bound) return;
  started = true;
  const url = `http://127.0.0.1:${bound}/present/`;
  console.log(`Presenter on this computer: ${url}`);
  if (lan) {
    console.log('To make a phone QR, open the presenter at your host network address. Possible IPv4 addresses:');
    const adapters = networkInterfaces();
    for (const [name, addresses] of Object.entries(adapters)) {
      for (const address of addresses) {
        if (address.family === 'IPv4' && !address.internal) console.log(`  ${name}: http://${address.address}:${bound}/present/`);
      }
    }
  } else if (!options.has('--no-browser')) {
    openBrowser(url);
  }
  console.log('Keep this terminal open during play. Press Ctrl+C to stop the game.');
});
