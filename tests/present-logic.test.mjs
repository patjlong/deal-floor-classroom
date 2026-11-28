// Runs the unit parts of tools/present-check.mjs, tools/present-r2-check.mjs, tools/present-r3-check.mjs and tools/present-r4-check.mjs (present/logic.js: START choice,
// rehearsal default, buzzer, key gate, blocked deal, kind subtype, fitSize, reveal price) with `npm test`. Without --url the tools need no server and no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('present/logic.js unit checks (tools/present-check.mjs, no server)', () => {
  const tool = fileURLToPath(new URL('../tools/present-check.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [tool], { encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');
  assert.equal(r.status, 0, out);
  assert.match(out, /PRESENT CHECK PASS/);
  assert.doesNotMatch(out, /FAIL/);
});

test('present round 2 unit checks (tools/present-r2-check.mjs, no server)', () => {
  const tool = fileURLToPath(new URL('../tools/present-r2-check.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [tool], { encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');
  assert.equal(r.status, 0, out);
  assert.match(out, /PRESENT R2 CHECK PASS/);
  assert.doesNotMatch(out, /FAIL/);
});

test('present round 3 unit checks (tools/present-r3-check.mjs, no server)', () => {
  const tool = fileURLToPath(new URL('../tools/present-r3-check.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [tool], { encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');
  assert.equal(r.status, 0, out);
  assert.match(out, /PRESENT R3 CHECK PASS/);
  assert.doesNotMatch(out, /FAIL/);
});

test('present round 4 unit checks (tools/present-r4-check.mjs, no server)', () => {
  const tool = fileURLToPath(new URL('../tools/present-r4-check.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [tool], { encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');
  assert.equal(r.status, 0, out);
  assert.match(out, /PRESENT R4 CHECK PASS/);
  assert.doesNotMatch(out, /FAIL/);
});
