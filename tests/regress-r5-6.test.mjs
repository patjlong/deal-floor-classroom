// Regression round 5.6: the phone's clean TEAM UP card builds its alt with the projector's dodgeAlts (only the BUY
// and MERGE the game allows), so phone and projector say the same "Dodged" line. A START "Practice with bots" refusal
// mid-game says bots come only on the Join screen (D twice works only there).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const read = (p) => fs.readFileSync(here + '../' + p, 'utf8');

test('phone result: the dodged line uses dodgeAlts, not proposer-first scoring', () => {
  const js = read('play/screens.js');
  assert.match(js, /import \{[^}]*\bdodgeAlts\b[^}]*\} from '\.\.\/present\/logic\.js'/);
  assert.match(js, /import \{[^}]*\bcanBuy\b[^}]*\bcanMerge\b[^}]*\} from '\.\.\/shared\/engine\.js'/);
  assert.match(js, /dodgeAlts\(\{ scoreDeal, canBuy, canMerge \}, DATA, a, b\)/);
  assert.match(js, /dodgedText\(r\.dealKind, r\.risks, safeAlts\(r\.a, r\.b\), TERMS\)/);
  assert.doesNotMatch(js, /kind: 'merge' \}\)/, 'no unconditional MERGE alt');
});

test('Practice with bots refused mid-game: the toast does not promise D twice off the Join screen', () => {
  const js = read('present/present.js');
  assert.match(js, /ab === 'refuse'\) \{ wantBots = false; toast\(S\.step === 0 \? '[^']*Press D twice[^']*' : '[^']*Bots only on the Join screen\.'/);
});
