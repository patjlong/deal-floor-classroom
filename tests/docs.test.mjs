// Keeps docs/VIEWS.md honest: everything the engine can emit or accept is written down there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as DATA from '../shared/data.js';
import { ERR, ROLE_IDS, PHASES, STEP_PHASE, fakeGameRun, demoPhoneViews, viewFor, presenterView } from '../shared/engine.js';

const doc = fs.readFileSync(new URL('../docs/VIEWS.md', import.meta.url), 'utf8');

test('VIEWS.md: no em dash', () => {
  assert.equal(doc.includes(String.fromCharCode(0x2014)), false);
});

test('VIEWS.md: every error code and its exact text is listed', () => {
  for (const [code, text] of Object.entries(ERR)) {
    assert.ok(doc.includes('`' + code + '`'), 'code ' + code);
    assert.ok(doc.includes(text), 'text for ' + code);
  }
});

test('VIEWS.md: every message type, admin op, event type, screen, demo screen and phase is listed', () => {
  for (const t of ['join', 'leave', 'claim', 'propose', 'vote', 'investigate', 'drill', 'admin']) assert.ok(doc.includes('| `' + t + '` |'), 'message ' + t);
  for (const op of ['phase', 'step', 'addTime', 'pause', 'resume', 'togglePause', 'deal', 'cancelDeal', 'accept', 'claim', 'unclaim', 'kick', 'reveal', 'bots', 'reset']) {
    assert.ok(doc.includes('`' + op + '`'), 'admin op ' + op);
  }
  const events = new Set();
  for (const groups of [4, 9, 12]) {
    for (const seed of [1, 2, 3]) for (const e of fakeGameRun(DATA, { groups, seed, until: 'wrap' }).state.events) events.add(e.type);
  }
  for (const t of ['join', 'leave', 'claim', 'unclaim', 'propose', 'vote', 'voteResult', 'offer', 'accepted', 'declined', 'deal', 'blocked', 'expired', 'investigate', 'phase', 'clock', 'reveal', 'dealCancelled', 'bots']) {
    assert.ok(doc.includes('| `' + t + '` |'), 'event ' + t + ' documented');
  }
  for (const t of events) assert.ok(doc.includes('| `' + t + '` |'), 'emitted event ' + t + ' is documented');
  const screens = new Set(Object.values(demoPhoneViews(DATA)).map((v) => v.screen));
  for (const sc of screens) assert.ok(doc.includes('| `' + sc + '` |'), 'screen ' + sc);
  for (const name of Object.keys(demoPhoneViews(DATA))) assert.ok(doc.includes('`' + name + '`'), 'demo ' + name);
  for (const ph of PHASES) assert.ok(doc.includes(ph), 'phase ' + ph);
  assert.ok(doc.includes('[join, join, join, deal, reveal, mirror, mirror, drill, wrap]'));
  assert.deepEqual(STEP_PHASE.length, 9);
  for (const r of ROLE_IDS) assert.ok(doc.includes('"' + r + '"') || doc.includes('`' + r + '`'), 'role ' + r);
});

test('VIEWS.md: the top-level keys of both views are described', () => {
  const v = viewFor(demoPhoneViews(DATA) && fakeGameRun(DATA, { groups: 3, seed: 1, until: 'deal', dealSeconds: 30 }).state, 'bot-12-1', 1);
  for (const k of Object.keys(v)) assert.ok(doc.includes('"' + k + '"'), 'phone view key ' + k);
  const p = presenterView(fakeGameRun(DATA, { groups: 3, seed: 1, until: 'reveal' }).state, 1);
  for (const k of Object.keys(p)) assert.ok(doc.includes('"' + k + '"'), 'presenter view key ' + k);
});
