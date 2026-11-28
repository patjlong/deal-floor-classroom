// Projector, round 5 fixes: a relaunch during the Wrap brings the class back, a double tap never answers its own
// "press again" prompt, a clicker can answer the Resume or New game card, a failed client load brings START back,
// the lobby never offers bots to a class, the rules' key line is always seen, and the reveal says when a group's
// Due Diligence lead found the risk that hit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  choiceDefault, goChoice, startChoice, classStash, savedAfter, confirmPress, knownText,
  CONFIRM_MS, CONFIRM_GAP_MS, LAST_STEP, SMALL_ROOM,
} from '../present/logic.js';
import { KNOWN_DILIGENCE_LABEL } from '../shared/engine.js';

const now = 1e12;
const live = (o = {}) => ({ ok: true, exists: true, step: 0, bots: false, players: 0, deals: 0, idleMs: 5000, ...o });
const saved = (o = {}) => ({ room: 'DZAF', key: 'k', at: now - 60000, bots: false, practice: false, step: 0, ...o });

test('a relaunch during the Wrap: the class room comes back (card, Resume gold), never a silent empty lobby', () => {
  const s = saved({ real: 8, step: LAST_STEP });
  const info = live({ step: LAST_STEP, players: 8, deals: 6 });
  assert.equal(choiceDefault(info, s, now), 'resume', 'Resume is the gold button');
  assert.equal(goChoice(info, s, now), 'ask', 'the shortcut shows the card');
  assert.equal(startChoice(info, s, now), 'ask', 'F5 + START asks too');
  // the same room one step earlier (the drill) already did this
  assert.equal(goChoice(live({ step: 7, players: 8, deals: 6 }), saved({ real: 8, step: 7 }), now), 'ask');
  // offline: what this browser remembers
  assert.equal(choiceDefault(null, s, now), 'resume');
  assert.equal(goChoice(null, s, now), 'ask');
  // a class that pressed D and finished with bots still on: still a class
  const d = savedAfter(saved(), true, LAST_STEP, now - 1000, 30);
  assert.equal(goChoice(live({ step: LAST_STEP, bots: true, players: 45, deals: 6 }), d, now), 'ask');
  // the Practice shortcut set the finished class aside: the class shortcut brings it back
  const prac = saved({ room: 'PRAC', key: 'p', bots: true, practice: true, real: 0 });
  assert.equal(classStash(prac, s, info, now), 'use');
});

test('a finished rehearsal, an old game or a gone room is still a fresh room', () => {
  assert.equal(goChoice(live({ step: LAST_STEP, players: SMALL_ROOM }), saved({ real: SMALL_ROOM, step: LAST_STEP }), now), 'new', 'a few phones');
  assert.equal(goChoice(live({ step: LAST_STEP, players: 0 }), saved({ step: LAST_STEP }), now), 'new', 'no phones');
  assert.equal(goChoice(null, saved({ step: LAST_STEP }), now), 'new', 'offline, no phones saved');
  assert.equal(goChoice(live({ step: LAST_STEP, players: 30 }), saved({ real: 30, step: LAST_STEP, at: now - 3 * 3600 * 1000 }), now), 'new', 'yesterday');
  assert.equal(goChoice({ exists: false }, saved({ real: 30, step: LAST_STEP }), now), 'new', 'gone');
  const prac = savedAfter(saved(), true, LAST_STEP, now - 1000, 1);
  assert.equal(goChoice(live({ step: LAST_STEP, bots: true, players: 16 }), prac, now), 'new', 'bots and one real phone');
});

test('"press again": a double tap or a bouncing clicker never confirms; a deliberate second press does', () => {
  const t0 = now;
  assert.equal(confirmPress('endwin', '', 0, t0), 'arm', 'first press shows the prompt');
  assert.equal(confirmPress('endwin', 'endwin', t0, t0 + 250), 'wait', 'a double tap 250 ms later');
  assert.equal(confirmPress('endwin', 'endwin', t0, t0 + CONFIRM_GAP_MS - 1), 'wait');
  assert.equal(confirmPress('endwin', 'endwin', t0, t0 + CONFIRM_GAP_MS), 'confirm', 'a deliberate second press');
  assert.equal(confirmPress('endwin', 'endwin', t0, t0 + 1500), 'confirm');
  assert.equal(confirmPress('endwin', 'endwin', t0, t0 + CONFIRM_MS), 'arm', 'too late: asks again');
  assert.equal(confirmPress('reopen', 'endwin', t0, t0 + 1000), 'arm', 'another prompt');
  // a burst of taps 300 ms apart (present.js re-arms from each ignored tap): none of them confirms
  let what = '', at = 0, confirmed = false;
  for (let i = 0; i < 6; i++) {
    const c = confirmPress('reopen', what, at, t0 + i * 300);
    if (c === 'confirm') { confirmed = true; break; }
    what = 'reopen'; at = t0 + i * 300;
  }
  assert.equal(confirmed, false);
});

test('reveal: a risk the other side\'s Due Diligence had checked says so', () => {
  const d = { a: 'celsius', b: 'pepsico', ga: 2, gb: 5 };
  assert.equal(knownText({ co: 'celsius', term: 'integration', known: true }, d, KNOWN_DILIGENCE_LABEL), 'Group 5\'s Due Diligence found it.');
  assert.equal(knownText({ co: 'pepsico', term: 'culture', known: true }, d, KNOWN_DILIGENCE_LABEL), 'Group 2\'s Due Diligence found it.');
  assert.equal(knownText({ co: 'celsius', term: 'integration' }, d, KNOWN_DILIGENCE_LABEL), '', 'not checked: no line');
  // the "Poor due diligence" card already carries the label as its title
  assert.equal(knownText({ co: 'celsius', term: 'diligence', label: KNOWN_DILIGENCE_LABEL, known: true }, d, KNOWN_DILIGENCE_LABEL), '');
  assert.equal(knownText({ co: 'other', known: true }, d, KNOWN_DILIGENCE_LABEL), 'Due Diligence found it.');
});

const here = fileURLToPath(new URL('.', import.meta.url));
const read = (p) => fs.readFileSync(here + '../' + p, 'utf8');

test('present.js: prompts use confirmPress, the clicker answers the card, a failed client load brings START back', () => {
  const js = read('present/present.js');
  assert.match(js, /const c = confirmPress\(what, confirmWhat, confirmAt, now\);/);
  assert.doesNotMatch(js, /now - confirmAt < 2600/);
  assert.match(js, /if \(k === 'PageUp'\) \{ e\.preventDefault\(\); choiceFocus\(/, 'PageUp switches buttons');
  assert.match(js, /if \(k === 'Enter' \|\| k === ' ' \|\| k === 'PageDown'\) \{/, 'PageDown presses the gold button');
  const cl = js.slice(js.indexOf('async function connectLive'), js.indexOf('function connectTo'));
  const firstCatch = cl.slice(cl.indexOf("console.warn('client load failed'"), cl.indexOf('try {', cl.indexOf("console.warn('client load failed'")));
  assert.match(firstCatch, /showStart\(true\);/, 'START comes back');
  assert.match(firstCatch, /toast\(/, 'and says why');
  assert.match(cl, /await sleep\(1500\); S\.client = await loadClient\(\);/, 'one retry first');
});

test('screens.js: no bots offer on a class lobby, the rules finish their build first, plain words', () => {
  const sc = read('present/screens.js');
  assert.match(sc, /pb\.hidden = !on;/);
  assert.match(sc, /\{ mount: s2Mount, buildPass: 1 \}/);
  assert.match(sc, /Hands up: why your pick over the others\?/);
  assert.match(sc, /Nothing fit\./);
  assert.doesNotMatch(sc, /No tags matched/);
  const css = read('present/present.css');
  assert.doesNotMatch(css, /\.dr\.empty \{ box-shadow: inset/, 'the drill row ring sits outside the words');
});

test('round 5 files: no em dash', () => {
  for (const f of ['present/logic.js', 'present/present.js', 'present/screens.js', 'present/present.css', 'tests/present-r5.test.mjs']) {
    assert.ok(!read(f).includes(String.fromCharCode(0x2014)), f);
  }
});
