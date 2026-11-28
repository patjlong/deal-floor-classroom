import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit, devices } from '@playwright/test';

const value = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const base = value('--url', 'http://127.0.0.1:8787').replace(/\/$/, '');
const out = resolve(value('--shots', 'test-results/browser'));
const laptop = await chromium.launch();
const mobile = await webkit.launch();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pick = (control) => control.evaluate((el) => el.click());
await mkdir(out, { recursive: true });
try {
  const presenterContext = await laptop.newContext({ viewport: { width: 1280, height: 720 } });
  const pres = await presenterContext.newPage();
  const errors = [];
  pres.on('pageerror', (err) => errors.push(err.message));
  const ready = () => pres.waitForFunction(() => window.__dealFloor?.S.status === 'up' && window.__dealFloor.S.view);
  const shot = (page, name) => page.screenshot({ path: out + '/' + name + '.png' });
  await pres.goto(base + '/present/?go=1');
  await ready();
  const room = await pres.evaluate(() => window.__dealFloor.S.room);
  const join = base + '/play/?r=' + room;

  const phones = await Promise.all([false, false, true].map(async (poll) => {
    const context = await mobile.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
    if (poll) await context.addInitScript(() => { globalThis.WebSocket = undefined; });
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(join);
    await page.getByRole('button', { name: 'How to play' }).waitFor();
    return page;
  }));
  const [match, different, spectator] = phones;
  await pause(1100);
  await match.getByRole('button', { name: 'How to play' }).tap();
  const dialog = match.getByRole('dialog', { name: 'How to play' });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Integration sees fit/);
  await shot(match, 'phone-how-to-play');
  await dialog.getByRole('button', { name: 'Close directions' }).tap();
  await dialog.waitFor({ state: 'hidden' });
  await match.getByRole('button', { name: 'How to play' }).tap();
  await dialog.getByRole('button', { name: 'Back to game' }).tap();
  await dialog.waitFor({ state: 'hidden' });
  console.log('The phone guide opens, closes both ways and reopens.');

  await pres.evaluate(() => window.__dealFloor.goStep(7));
  await pres.waitForFunction(() => window.__dealFloor.S.view.step === 7);
  await Promise.all([match, different].map(async (page, i) => {
    await page.getByRole('button', { name: 'Start', exact: true }).waitFor();
    await pick(page.getByRole('button', { name: 'Start', exact: true }));
    for (const mode of ['acquire', 'merge', 'ally']) {
      const step = page.locator('.step-' + mode);
      await step.waitFor();
      await pick(step.locator('.dcard.pro').first());
      await pick(step.locator('.dcard.con').first());
      await pick(page.locator('.dock button'));
    }
    await pick(page.locator('.screen.final .kbtn').nth(i));
    await page.getByRole('heading', { name: 'Sent!' }).waitFor();
    assert.equal(await page.locator('.drill-feedback').count(), 0);
  }));
  await pres.waitForFunction(() => window.__dealFloor.S.view.drill.sent === 2);
  await pause(2700);
  await pres.keyboard.press('ArrowRight');
  await pres.locator('#dtask').filter({ hasText: /Hands up/ }).waitFor();
  await shot(pres, 'present-7-debrief');
  assert.equal(await match.locator('.drill-feedback').count(), 0);
  await pause(750);
  await pres.keyboard.press('ArrowRight');
  await pres.locator('#dtask').filter({ hasText: /Real life: ACQUIRE/ }).waitFor();
  await match.getByRole('heading', { name: 'Matched the real deal!' }).waitFor();
  await different.getByRole('heading', { name: 'Different from the real deal' }).waitFor();
  await spectator.getByRole('heading', { name: 'Real-world answer' }).waitFor();
  assert.match(await match.locator('.drill-feedback.match').innerText(), /Show this screen for candy/);
  assert.match(await different.locator('.drill-feedback.different').innerText(), /You chose MERGE/);
  assert.equal(await spectator.locator('.drill-feedback.match').count(), 0);
  assert.equal(await different.getByRole('button', { name: 'Change my pick' }).count(), 0);
  await Promise.all([
    shot(pres, 'present-7-answer'),
    shot(match, 'phone-drill-match'),
    shot(different, 'phone-drill-different'),
    shot(spectator, 'phone-drill-no-entry'),
  ]);
  await match.locator('.drill-feedback summary').tap();
  await match.getByText(/Pool technology/).waitFor();
  await shot(match, 'phone-drill-examples');
  console.log('Only the presenter reveal displayed green, red and neutral results. Rationale examples open on the phone.');

  await pause(800);
  await pres.keyboard.press('ArrowRight');
  const end = pres.locator('#endGame');
  await end.waitFor();
  await match.locator('.wrap .drill-feedback.match').waitFor();
  await pause(1600);
  await shot(pres, 'present-8-end');
  await shot(match, 'phone-wrap-match');
  await end.click();
  await pres.getByRole('dialog', { name: 'End this game?' }).waitFor();
  await shot(pres, 'present-end-confirmation');
  await pres.getByRole('button', { name: 'Keep open' }).click();
  assert.equal(await match.getByRole('heading', { name: 'Game ended' }).count(), 0);
  await end.click();
  await pres.locator('#endDialog [value="end"]').click();
  await Promise.all(phones.map((page) => page.getByRole('heading', { name: 'Game ended' }).waitFor()));
  assert.equal(await match.getByRole('button', { name: 'How to play' }).count(), 0);
  await shot(match, 'phone-ended');
  await spectator.reload();
  await spectator.getByRole('heading', { name: 'Game ended' }).waitFor();
  await pause(750);
  await spectator.getByRole('button', { name: 'Join another game' }).tap();
  await spectator.locator('.keypad').waitFor();
  const old = await (await fetch(base + '/api/room/' + room + '/info')).json();
  assert.equal(old.ended, true);
  const next = await pres.context().newPage();
  await next.goto(base + '/present/?go=1');
  await next.waitForFunction(() => window.__dealFloor?.S.status === 'up' && window.__dealFloor.S.view);
  assert.notEqual(await next.evaluate(() => window.__dealFloor.S.room), room);
  assert.equal(await next.evaluate(() => window.__dealFloor.S.view.teams.length), 0);
  assert.deepEqual(errors, []);
  console.log('One confirmed End signed off the WebSocket and polling phones, survived reload, and next launch got a fresh room.');
} finally {
  await mobile.close();
  await laptop.close();
}
