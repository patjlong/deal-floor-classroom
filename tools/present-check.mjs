// THE DEAL FLOOR: presenter-page checks for the class-day hazards (round 1 present fixes).
//   node tools/present-check.mjs                     unit checks of present/logic.js only (no server)
//   node tools/present-check.mjs --url http://localhost:8787   also drives the real /present page (Playwright Chromium)
// Browser checks: held keys cannot confirm a prompt, START's question defaults to New game for a practice room and
// asks when /info fails, D needs a second press with real players, the time-up buzzer plays once, a blocked deal gets
// only the gavel, the reveal waits for the final list and ignores a reflex double press, the ranking shows logos,
// the wrap hint, H, J, the join line, a step that fails to send is sent again, and a failed reveal is sent again.
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import {
  startChoice, choiceDefault, realPlayers, buzzOnEnd, dealBlocked, transportFailed, kindSub, makeKeyGate, fitSize, STALE_MS, IDLE_MS,
  CONFIRM_MS,
} from '../present/logic.js';

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const BASE = arg('url', null) ? String(arg('url')).replace(/\/+$/, '') : null;
const OUT = arg('out', null);
const errors = [];
let passes = 0;
const t0 = Date.now();
const check = (ok, label) => {
  const s = ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + 's';
  if (ok) { passes++; console.log(s, '  ok  ', label); } else { errors.push(label); console.log(s, '  FAIL', label); }
  return ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- unit checks: present/logic.js ---------------- */
function unit() {
  const now = 1e12;
  const fresh = { room: 'ABCD', key: 'k', at: now - 60000 };
  const old = { room: 'ABCD', key: 'k', at: now - STALE_MS - 1 };
  // START: when to ask
  check(startChoice(null, fresh, now) === 'ask', 'START asks when /info could not be read (no silent resume)');
  check(startChoice({ step: 0, bots: false, deals: 0 }, fresh, now) === 'resume', 'START resumes a fresh room still on the join step');
  check(startChoice({ step: 3, bots: false, deals: 0 }, fresh, now) === 'ask', 'START asks for a room past step 0');
  check(startChoice({ step: 0, bots: true, deals: 0 }, fresh, now) === 'ask', 'START asks for a room with bots');
  check(startChoice({ step: 0, bots: false, deals: 0 }, old, now) === 'ask', 'START asks for a room over 2 h old');
  // which button is highlighted
  check(choiceDefault({ step: 3, bots: true, idleMs: 1000 }, fresh, now) === 'new', 'question highlights New game for a practice room');
  check(choiceDefault({ step: 3, bots: false, idleMs: 1000 }, old, now) === 'new', 'question highlights New game for an old room');
  check(choiceDefault({ step: 3, bots: false, idleMs: IDLE_MS + 1 }, fresh, now) === 'new', 'question highlights New game for a room idle 20+ min');
  check(choiceDefault({ step: 3, bots: false, idleMs: 3000, deals: 4 }, fresh, now) === 'resume', 'mid-class refresh still highlights Resume');
  check(choiceDefault(null, { ...fresh, bots: true }, now) === 'new', 'offline: a saved practice room highlights New game');
  check(choiceDefault(null, fresh, now) === 'resume', 'offline: a fresh saved class room highlights Resume');
  // real players
  const v = { teams: [{ members: [{ bot: true }, { bot: false }] }, { members: [{ bot: true }] }] };
  check(realPlayers(v) === 1 && realPlayers({ teams: [{ members: [{ bot: true }] }] }) === 0 && realPlayers(null) === 0, 'realPlayers counts only non-bot phones');
  // buzzer
  const prev = { phase: 'deal', timer: { endsAt: now, paused: false } };
  check(buzzOnEnd(prev, { phase: 'reveal', now: now + 120 }, now + 150, 0, 0) === true, 'buzzer on a window that timed out on the server');
  check(buzzOnEnd(prev, { phase: 'reveal', now: now + 120 }, now + 150, now - 300, 0) === false, 'no buzzer when the presenter ended the window');
  check(buzzOnEnd({ phase: 'deal', timer: { endsAt: now + 60000 } }, { phase: 'reveal', now }, now, 0, 0) === false, 'no buzzer with a minute left');
  check(buzzOnEnd({ phase: 'deal', timer: { endsAt: now, paused: true } }, { phase: 'reveal', now }, now, 0, 0) === false, 'no buzzer when paused');
  check(buzzOnEnd(prev, { phase: 'reveal', now: now + 120 }, now + 150, 0, now) === false, 'buzzer plays once (just buzzed)');
  check(buzzOnEnd({ phase: 'reveal' }, { phase: 'reveal' }, now, 0, 0) === false, 'no buzzer without a deal-to-reveal change');
  // blocked deal
  check(dealBlocked({ deals: [{ a: 'pepsico', b: 'coca-cola', score: { blocked: true } }] }, 'coca-cola', 'pepsico') === true, 'dealBlocked from the score (either order)');
  check(dealBlocked({ deals: [{ a: 'nike', b: 'skims', score: { blocked: false } }], events: [{ type: 'blocked', a: 'x', b: 'y' }] }, 'nike', 'skims') === false, 'a normal deal is not blocked');
  check(dealBlocked({ deals: [], events: [{ type: 'blocked', a: 'pepsico', b: 'coca-cola' }] }, 'pepsico', 'coca-cola') === true, 'dealBlocked from a blocked event');
  // transport failure vs a server "no"
  check(transportFailed({ ok: false, reason: 'No connection. Trying again.' }) && transportFailed(null) && transportFailed({ ok: false, reason: 'Closed.' }), 'transportFailed: no connection');
  check(!transportFailed({ ok: true }) && !transportFailed({ ok: false, reason: 'That step does not exist.' }), 'transportFailed: ok or a server refusal is not retried');
  // the TEAM UP subtype comes from shared/data.js
  check(kindSub(DATA.KINDS, 'contract') === 'Contract' && kindSub(DATA.KINDS, 'stake') === 'Buy a stake' && kindSub(DATA.KINDS, 'jv') === 'Joint venture' && kindSub(DATA.KINDS, 'buy') === '', 'kindSub reads KINDS labels');
  // key gate
  const g = makeKeyGate();
  check(g.press('ArrowLeft', false) === true, 'key gate: first press counts');
  check(g.press('ArrowLeft', true) === false, 'key gate: auto-repeat ignored');
  check(g.press('ArrowLeft', false) === false, 'key gate: a second keydown without keyup (clicker) ignored');
  g.release('ArrowLeft');
  check(g.press('ArrowLeft', false) === true, 'key gate: a new press after release counts');
  g.reset();
  check(g.press('ArrowLeft', false) === true, 'key gate: reset (window blur) clears held keys');
  check(fitSize((s) => s * 10, 250, 30, 18) === 25 && fitSize((s) => s * 100, 250, 30, 18) === 18, 'fitSize picks the largest size that fits');
}

/* ---------------- browser checks ---------------- */
async function browser() {
  const { chromium } = await import('playwright');
  const { connect } = await import('../shared/client.js');
  const b = await chromium.launch({ args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => { window.__dfAudioLog = []; });
  const pageErrors = [];
  const watch = (p, name) => { p.on('pageerror', (e) => pageErrors.push(name + ': ' + e.message)); };
  const S = (p, e) => p.evaluate('(() => { const S = window.__dealFloor && window.__dealFloor.S; return ' + e + '; })()');
  const waitS = async (p, e, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await S(p, e)) return true; } catch (x) { /* not yet */ } await sleep(80); } return false; };
  const shot = async (p, name) => { if (OUT) await p.screenshot({ path: OUT.replace(/\/+$/, '') + '/' + name + '.png' }); };
  const admin = (p, msg) => p.evaluate((m) => window.__dealFloor.S.actions.admin(m), msg);
  const sfx = (p, since) => p.evaluate((t) => (window.__dfAudioLog || []).filter((c) => c.t >= t && c.fn === 'sfx').map((c) => c.a[0]), since);
  const now = (p) => p.evaluate(() => Date.now());

  /* 1. a rehearsal with bots, then class day in the same browser */
  let p = await ctx.newPage(); watch(p, 'rehearsal');
  await p.goto(BASE + '/present/?autostart=1&bots=1');
  check(await waitS(p, 'S.view && S.view.bots && S.view.bots.on', 20000), 'rehearsal room has bots on');
  const rehearsal = await S(p, 'S.room');
  await p.evaluate(() => window.__dealFloor.goStep(1));
  await waitS(p, 'S.view.step === 1');
  await sleep(500);
  await p.close();
  p = await ctx.newPage(); watch(p, 'classday');
  await p.goto(BASE + '/present/');
  await p.waitForFunction(() => !!window.__dealFloor);
  await sleep(800);
  await p.keyboard.press('Space');
  await p.waitForSelector('#st-choice:not([hidden])', { timeout: 8000 });
  await sleep(450);   // a press in the first 0.25 s after the question appears is taken as a bounce
  const ch = await p.evaluate(() => ({ focus: document.activeElement && document.activeElement.id, primary: document.querySelector('#st-choice .primary') && document.querySelector('#st-choice .primary').id, resume: document.querySelector('#ch-resume').textContent, keys: document.querySelector('#ch-keys').textContent }));
  check(ch.focus === 'ch-new' && ch.primary === 'ch-new', 'class day: the question highlights New game (focus and gold) for the practice room');
  check(/PRACTICE/.test(ch.resume), 'class day: the resume button says PRACTICE (' + ch.resume + ')');
  check(/Enter/.test(ch.keys) && /New game/.test(ch.keys), 'class day: the key line says what Enter does (' + ch.keys.replace(/\s+/g, ' ') + ')');
  await shot(p, 'choice-practice');
  await p.keyboard.press('ArrowLeft');
  check(await p.evaluate(() => document.activeElement.id === 'ch-resume' && document.querySelector('#ch-resume').classList.contains('primary')), 'Left moves the highlight to Resume');
  await p.keyboard.press('ArrowRight');
  check(await p.evaluate(() => document.activeElement.id === 'ch-new'), 'Right moves it back to New game');
  await p.keyboard.press('Enter');
  check(await waitS(p, 'S.started && S.room && S.view', 10000), 'Enter starts');
  const classRoom = await S(p, 'S.room');
  check(classRoom !== rehearsal && !(await S(p, 'S.view.bots.on')) && (await S(p, 'S.step')) === 0, 'Enter made a NEW room on step 0 with no bots (' + rehearsal + ' -> ' + classRoom + ')');

  /* 2. /info fails once (Wi-Fi sign-in page): START asks instead of resuming silently */
  const q = await ctx.newPage(); watch(q, 'noinfo');
  await q.route('**/api/room/*/info', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>Sign in to Wi-Fi</html>' }));
  await q.goto(BASE + '/present/');
  await q.waitForSelector('#startBtn');
  await sleep(1500);
  await q.click('#startBtn', { force: true });
  await sleep(2500);
  const nq = await q.evaluate(() => ({ choice: !document.querySelector('#st-choice').hidden, started: window.__dealFloor.S.started, sub: document.querySelector('#ch-sub').textContent }));
  check(nq.choice && !nq.started, 'START asks when /info returns a sign-in page (' + nq.sub + ')');
  await q.close();

  /* 3. live class room: D with a real player, held keys, J, join line */
  const phone = connect({ room: classRoom, dev: 'pcheck-phone1', base: BASE, onState: () => {} });
  await sleep(300);
  const jr = await phone.send({ t: 'join', grp: 3 });
  check(jr && jr.ok, 'a real phone joined group 3');
  check(await waitS(p, '(S.view.teams || []).some((t) => t.grp === 3)'), 'presenter sees the real phone');
  await p.keyboard.press('d');
  await sleep(900);
  check(!(await S(p, 'S.view.bots.on')) && /Press D again/.test(await p.evaluate(() => document.getElementById('toast').textContent)), 'one D with a real player only asks (bots stay off)');
  await sleep(CONFIRM_MS - 900 + 300);   // the confirm runs out
  await p.keyboard.press('d');
  await sleep(300);
  await p.keyboard.press('d');
  await sleep(600);
  check(!(await S(p, 'S.view.bots.on')), 'a double tap of D (300 ms) does not answer its own question (round 5)');
  await sleep(300);
  await p.keyboard.press('d');
  check(await waitS(p, 'S.view.bots.on', 5000), 'D twice adds the bots');
  await p.keyboard.press('d');
  check(await waitS(p, '!S.view.bots.on', 5000), 'one D turns them off again');
  await p.evaluate(() => window.__dealFloor.goStep(1));
  await sleep(600);
  check(!(await p.evaluate(() => /bots/.test(document.getElementById('hint').textContent))), 'no D hint after step 0 when bots are off');
  const jc = await p.evaluate(() => { const b = document.querySelector('.joinchip b'); const u = document.querySelector('.joinchip .ju'); return b && u ? { code: b.textContent, codePx: parseFloat(getComputedStyle(b).fontSize), urlPx: parseFloat(getComputedStyle(u).fontSize) } : null; });
  check(jc && jc.code === classRoom && jc.codePx >= 28 && jc.urlPx >= 18, 'step 1 shows the room code big (' + JSON.stringify(jc) + ')');
  await p.keyboard.press('j');
  await sleep(500);
  check(await p.evaluate(() => !document.getElementById('joinbox').hidden && !!document.querySelector('#qr3 canvas, #qr3 img, #qr3 .qrfail')), 'J shows the big join card');
  await shot(p, 'join-card');
  await p.keyboard.press('j');
  await sleep(300);
  check(await p.evaluate(() => document.getElementById('joinbox').hidden) && (await S(p, 'S.step')) === 1, 'J again closes it, step unchanged');
  await p.evaluate(() => window.__dealFloor.goStep(3));
  check(await waitS(p, 'S.view.phase === "deal" && S.step === 3'), 'deal window open');
  await sleep(1200);
  await shot(p, 'floor-join');
  const jc3 = await p.evaluate(() => { const b = document.querySelector('.s3 .joinchip b'); return b ? parseFloat(getComputedStyle(b).fontSize) : 0; });
  check(jc3 >= 28, 'deal floor header shows the room code at ' + jc3 + ' px');
  // held Left: keydown, auto-repeat keydown, keyup
  await p.keyboard.down('ArrowLeft');
  await sleep(450);
  await p.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', repeat: true, bubbles: true })));
  await p.keyboard.up('ArrowLeft');
  await sleep(1500);
  check((await S(p, 'S.step')) === 3 && (await S(p, 'S.view.phase')) === 'deal', 'holding Left does not stop the deal window');
  // a clicker: two keydowns, no keyup between
  await sleep(2800);
  await p.keyboard.down('PageDown');
  await sleep(300);
  await p.keyboard.down('PageDown');
  await p.keyboard.up('PageDown');
  await sleep(1500);
  check((await S(p, 'S.step')) === 3 && (await S(p, 'S.view.phase')) === 'deal', 'a repeating clicker PageDown does not end the window');
  await sleep(2800);

  /* 4. deals, a blocked deal's sound, buzzer on time-out */
  let t = await now(p);
  check((await admin(p, { op: 'deal', from: 'nike', to: 'skims', kind: 'buy' })).ok !== false, 'deal 1 made (Nike buys Skims)');
  check((await admin(p, { op: 'deal', from: 'waymo', to: 'uber', kind: 'contract' })).ok !== false, 'deal 2 made (Waymo + Uber contract)');
  await sleep(1500);
  t = await now(p);
  check((await admin(p, { op: 'deal', from: 'pepsico', to: 'coca-cola', kind: 'buy' })).ok !== false, 'deal 3 made (PepsiCo buys Coca-Cola)');
  await sleep(1800);
  const bs = await sfx(p, t);
  check(bs.includes('blocked') && !bs.includes('buy'), 'blocked deal: gavel only, no BUY cheer (' + bs.join(',') + ')');
  t = await now(p);
  const left = await p.evaluate(() => { const t = window.__dealFloor.S.view.timer; return t.endsAt - (Date.now() + window.__dealFloor.S.skew); });
  await admin(p, { op: 'addTime', seconds: -Math.floor(left / 1000 - 4), confirm: true });   // the window runs out in about 4 s
  check(await waitS(p, 'S.step === 4 && S.view.phase === "reveal"', 15000), 'window ran out on the server');
  await sleep(600);
  const bz = (await sfx(p, t)).filter((x) => x === 'buzzer').length;
  check(bz === 1, 'time-up buzzer played once (' + bz + ')');

  /* 5. reveal: reflex double press, failed reveal sent again */
  await waitS(p, 'S.step === 4 && !S.revealHold');
  await sleep(400);
  // make the next reveal send fail once on the way
  await p.evaluate(() => {
    const c = window.__dealFloor.S.conn;
    const orig = c.admin.bind(c);
    let failed = 0;
    c.admin = (m) => (m && m.op === 'reveal' && !failed++ ? Promise.resolve({ ok: false, reason: 'No connection. Trying again.' }) : orig(m));
  });
  check((await S(p, 'S.revealIdx')) === 0, 'reveal starts at card 1');
  await p.keyboard.press('ArrowRight');
  await sleep(60);
  await p.keyboard.press('ArrowRight');
  await sleep(300);
  check((await S(p, 'S.revealIdx')) === 0, 'a reflex double press during the animation stays on card 1');
  const id0 = await p.evaluate(() => { const S = window.__dealFloor.S; const ds = (S.view.deals || []).slice().sort((a, b) => (a.score.value - b.score.value) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true })); return ds[0] && ds[0].id; });
  check(await waitS(p, '(S.view.revealed || []).includes(' + JSON.stringify(id0) + ')', 8000), 'card 1 reaches the phones even though its first reveal send failed');
  await sleep(800);
  await p.keyboard.press('ArrowRight');
  await sleep(400);
  check((await S(p, 'S.revealIdx')) === 1, 'a deliberate press later moves to card 2');
  // ranking
  await p.evaluate(() => window.__dealFloor.goStep(4, { revealIdx: (window.__dealFloor.S.view.deals || []).length }));
  await sleep(4000);
  const rk = await p.evaluate(() => ({ rows: document.querySelectorAll('.rank li').length, logos: document.querySelectorAll('.rank li .art.logo').length, pills: Array.from(document.querySelectorAll('.rank .kpill')).map((x) => x.textContent) }));
  check(rk.rows >= 3 && rk.logos === rk.rows * 2, 'ranking rows show both logos (' + JSON.stringify(rk) + ')');
  check(rk.pills.includes('Contract'), 'ranking names the kind of team-up');
  await shot(p, 'ranking');

  /* 6. a step that fails to send is sent again */
  await p.evaluate(() => {
    const c = window.__dealFloor.S.conn;
    const orig = c.admin.bind(c);
    let failed = 0;
    c.admin = (m) => (m && m.op === 'step' && failed++ < 2 ? Promise.resolve({ ok: false, reason: 'No connection. Trying again.' }) : orig(m));
  });
  await p.evaluate(() => window.__dealFloor.goStep(7));
  check(await waitS(p, 'S.view.step === 7', 9000) && (await S(p, 'S.step')) === 7, 'a failed step send is retried until the server has step 7');
  await sleep(1500);
  await shot(p, 'drill');

  /* 7. wrap: no "→ End", → says last screen, H leaves a keycap */
  await p.evaluate(() => window.__dealFloor.goStep(8));
  await waitS(p, 'S.view.step === 8');
  await sleep(5500);
  const h8 = await p.evaluate(() => document.getElementById('hint').textContent);
  check(!/→/.test(h8), 'wrap hint has no → (' + h8 + ')');
  await p.keyboard.press('ArrowRight');
  await sleep(300);
  check(/last screen/.test(await p.evaluate(() => document.getElementById('toast').textContent)), '→ on the wrap says it is the last screen');
  await p.keyboard.press('h');
  await sleep(300);
  check(/H/.test(await p.evaluate(() => document.getElementById('hint').textContent)), 'with hints hidden an H keycap stays');
  await p.keyboard.press('h');

  /* 8. presenter ends a live window by hand: no buzzer, the reveal waits for the final list */
  await p.evaluate(() => window.__dealFloor.goStep(3));
  check(await waitS(p, 'S.view.phase === "deal" && S.step === 3', 8000), 'deal window reopened');
  await sleep(1500);
  t = await now(p);
  await p.keyboard.press('ArrowRight');
  await sleep(200);
  await p.keyboard.press('ArrowRight');
  await sleep(500);
  check((await S(p, 'S.step')) === 3 && (await S(p, 'S.view.phase')) === 'deal', 'a double → (200 ms) does not end the window (round 5)');
  await sleep(400);
  await p.keyboard.press('ArrowRight');
  check(await waitS(p, 'S.step === 4 && !S.revealHold && S.view.phase === "reveal"', 8000), 'hand-ended window: the reveal starts after the server list arrives');
  await sleep(500);
  check(!(await sfx(p, t)).includes('buzzer'), 'no buzzer when the presenter ends the window');

  phone.close();
  check(pageErrors.length === 0, 'no page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  await b.close();
}

unit();
if (BASE) {
  try { await browser(); } catch (e) { check(false, 'browser run threw: ' + (e && e.stack || e)); }
}
console.log(errors.length ? `PRESENT CHECK FAIL (${errors.length} of ${passes + errors.length})` : `PRESENT CHECK PASS (${passes} checks)`);
process.exit(errors.length ? 1 : 0);
