import { cp, copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const path = (name) => fileURLToPath(new URL('../' + name, import.meta.url));
for (const directory of ['assets', 'play', 'present', 'shared']) {
  await cp(path(directory), path('public/' + directory), { recursive: true });
}
await mkdir(path('public/assets/vendor'), { recursive: true });
await copyFile(require.resolve('gsap/dist/gsap.min.js'), path('public/assets/vendor/gsap.min.js'));
await copyFile(require.resolve('qrcodejs2/qrcode.min.js'), path('public/assets/vendor/qrcode.min.js'));
