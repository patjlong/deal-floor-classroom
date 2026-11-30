import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit, devices, expect } from '@playwright/test';

const value = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const base = value('--url', 'http://127.0.0.1:8787').replace(/\/$/, '');
const out = resolve(value('--shots', 'test-results/browser'));
const laptop = await chromium.launch();
const mobile = await webkit.launch();
const errors = [];
const appearanceFailures = [];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pick = (control) => control.evaluate((el) => el.click());
await mkdir(out, { recursive: true });
try {
  const presenterContext = await laptop.newContext({ viewport: { width: 1280, height: 720 } });
  const pres = await presenterContext.newPage();
  pres.on('pageerror', (err) => errors.push(err.message));
  const ready = () => pres.waitForFunction(() => window.__dealFloor?.S.status === 'up' && window.__dealFloor.S.view);
  async function shot(page, name) {
    await page.locator('#storyArt img').evaluateAll(logos => Promise.all(logos.map(logo => logo.decode())));
    await page.locator('#opening:visible, .cold-board:visible').evaluateAll(sections =>
      Promise.all(sections.flatMap(section => section.getAnimations({subtree:true}))
        .filter(animation => Number.isFinite(animation.effect.getComputedTiming().endTime))
        .map(animation => animation.finished.catch(() => {}))));
    const overflow = await page.locator('#endGame:visible, #presentNav button:visible, #opening:visible :is(h1,p,img,video,#dealOptions,#neighbor):visible, .cold-board :is(h1,p,td,#coldQR,.poll-row):visible').evaluateAll(elements => elements.filter(el => {
      const box = el.getBoundingClientRect();
      return box.left < -1 || box.top < -1 || box.right > innerWidth+1 || box.bottom > innerHeight+1;
    }).map(el => el.textContent || el.tagName));
    assert.deepEqual(overflow,[],name+' viewport fit');
    await page.screenshot({ path: out + '/' + name + '.png' });
  }
  const polling = await laptop.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: value('--motion','no-preference') });
  const projector = await polling.newPage();
  projector.on('pageerror', err => errors.push('Cold-open presenter: ' + err.message));
  await projector.goto(base + '/present/?go=1');
  await projector.getByRole('heading',{name:'Ridgeline Beverage Distribution'}).waitFor();
  await shot(projector, '01-story');
  await projector.keyboard.press('ArrowRight');
  const fizz = projector.locator('#storyArt video');
  await expect(fizz).toBeVisible();
  assert.equal(await fizz.evaluate(video => video.loop), false, 'Fizz must not loop');
  await projector.waitForFunction(() => document.querySelector('#storyArt video')?.currentTime > 0);
  await projector.waitForFunction(() => document.querySelector('#storyArt video')?.ended, null, { timeout: 30000 });
  await pause(500);
  assert.equal(await fizz.evaluate(video =>
    video.ended && video.paused && !video.loop && Math.abs(video.duration - video.currentTime) < 0.05), true);
  await shot(projector, '01-fizz');
  await projector.keyboard.press('ArrowRight');
  await shot(projector, '01-market-row');
  await projector.keyboard.press('ArrowLeft');
  await projector.getByRole('heading',{name:'Fizz',exact:true}).waitFor();
  await projector.keyboard.press('ArrowRight');
  await projector.keyboard.press('ArrowRight');
  await shot(projector, '02-discuss');
  await projector.keyboard.press('PageDown');
  await projector.locator('#coldQR').waitFor();
  const pollRoom = await projector.evaluate(() => window.__dealFloor.S.room);
  const pollTarget = new URL('/play/', base);
  pollTarget.searchParams.set('r', pollRoom);
  async function checkPollQr() {
    const qr = projector.locator('#coldQR');
    await expect(qr).toHaveAttribute('title', pollTarget.href);
    await expect(qr.locator('img')).toBeVisible();
    const link = projector.getByRole('link', { name: pollTarget.href, exact: true });
    await expect(link).toHaveAttribute('href', pollTarget.href);
    await projector.emulateMedia({ media: 'print' });
    try {
      await expect(qr.locator('img')).toBeVisible();
      await expect(link).toBeVisible();
    } finally {
      await projector.emulateMedia({ media: null });
    }
  }
  await checkPollQr();
  const voter = await mobile.newPage(devices['iPhone 13']);
  await voter.goto(base + '/play/?r=' + pollRoom);
  async function cast(label, counts) {
    const button = voter.getByRole('button', {name:label,exact:true});
    await button.waitFor();
    await expect(projector.locator('#coldTotal')).toHaveText('0 responses');
    await expect(projector.locator('.poll-row b')).toHaveText(['0', '0', '0']);
    await pause(1100);
    const qr = await projector.locator('#coldQR').elementHandle();
    const focus = await projector.evaluateHandle(() => document.activeElement);
    await button.click();
    await projector.waitForFunction(() => document.querySelector('#coldTotal')?.textContent.startsWith('1 response'));
    await expect(projector.locator('#coldTotal')).toHaveText('1 response');
    await expect(projector.locator('.poll-row b')).toHaveText(counts);
    assert.equal(await qr.evaluate(el => el.isConnected),true);
    assert.equal(await focus.evaluate(el => el === document.activeElement),true);
  }
  await cast('Buy the drink brand', ['1', '0', '0']);
  await shot(projector,'poll-1');
  async function waitForReveal(stage, heading, timeout) {
    const qr = await projector.locator('#coldQR').elementHandle();
    const deadline = await projector.evaluate(() => window.__dealFloor.S.view.coldOpen.voteEndsAt);
    for (const [button,expected] of [['#moreVote',deadline+30000],['#lessVote',deadline]]) {
      await projector.locator(button).click();
      await projector.waitForFunction(value => window.__dealFloor.S.view.coldOpen.voteEndsAt === value,expected);
    }
    await projector.keyboard.press('ArrowLeft');
    assert.equal(await qr.evaluate(el => el.isConnected),true);
    assert.equal(await projector.evaluate(() => window.__dealFloor.S.view.coldOpen.stage),stage);
    await projector.keyboard.press('ArrowRight');
    await projector.getByRole('heading',{name:heading,exact:true}).waitFor({timeout});
  }
  await waitForReveal('vote1','The opening call',125000);
  await projector.getByText('Voting ended',{exact:true}).waitFor();
  assert.deepEqual(await projector.locator('.podium b').allTextContents(),['First','Second (tie)','Second (tie)']);
  await expect(projector.locator('.podium span')).toHaveText(['1 vote', '0 votes', '0 votes']);
  await shot(projector,'03-baseline');
  await projector.keyboard.press('ArrowRight');
  await projector.getByRole('heading',{name:'The pilot offer'}).waitFor();
  await projector.locator('.pilot-photo span').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await shot(projector,'04-pilot');
  await projector.keyboard.press('ArrowRight');
  await projector.locator('#coldQR').waitFor();
  await checkPollQr();
  await cast('Team up on distribution', ['0', '0', '1']);
  await shot(projector,'poll-2');
  await waitForReveal('vote2','The second call',95000);
  assert.deepEqual(await projector.locator('.podium b').allTextContents(),['First','Second (tie)','Second (tie)']);
  await expect(projector.locator('.podium span')).toHaveText(['1 vote', '0 votes', '0 votes']);
  await shot(projector,'05-second-call');
  await projector.keyboard.press('ArrowRight');
  await projector.getByRole('heading',{name:'What changed?'}).waitFor();
  assert.deepEqual(await projector.locator('.cold-board td').allTextContents(),['1','0','0','0','0','1']);
  await shot(projector,'05-comparison');
  await projector.keyboard.press('ArrowRight');
  await projector.locator('#startBtn').waitFor();
  await shot(projector,'06-start');
  await projector.keyboard.press('PageDown');
  await projector.waitForFunction(() => !window.__dealFloor.S.view.coldOpen);
  await projector.locator('#qr img').waitFor();
  assert.equal(await projector.locator('#qr').getAttribute('title'), pollTarget.href);
  await pause(1100);
  await shot(projector,'07-lobby');
  await voter.getByRole('heading',{name:'Your group number?'}).waitFor();
  assert.equal(await projector.evaluate(() => window.__dealFloor.S.room),pollRoom);
  await polling.close();
  await voter.close();
  await pres.goto(base + '/present/?autostart=1');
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

  async function advanceTo(target) {
    for (let press = 0; press < 4 && !(await target.isVisible()); press++) {
      // Presenter navigation debounces rapid presses and may finish a build before advancing.
      await pause(800);
      await pres.keyboard.press('ArrowRight');
      await target.waitFor({ timeout: 1200 }).catch(error => {
        if (error.name !== 'TimeoutError') throw error;
      });
    }
    await target.waitFor({ timeout: 3000 });
  }
  await pres.locator('#qr img').waitFor();
  for (const [page, group] of [[match, 1], [different, 2]]) {
    await page.locator('.gbtn').filter({ has: page.getByText(String(group), { exact: true }) }).tap();
    await page.locator('.ctile:not(.taken)').first().tap();
    await page.getByRole('button', { name: /^Pick / }).tap();
  }
  await pres.waitForFunction(() => window.__dealFloor.S.view.teams.filter(team => team.co).length === 2);
  await advanceTo(pres.getByRole('heading', { name: 'Compare your options' }));
  await pres.waitForFunction(() => window.__dealFloor.S.view.step === 2);
  const marketOpenedAfter = Date.now();
  await advanceTo(pres.locator('.s3'));
  await pres.waitForFunction(() => window.__dealFloor.S.view.step === 3 && window.__dealFloor.S.view.phase === 'deal');
  const timer = await pres.evaluate(() => window.__dealFloor.S.view.timer);
  assert.equal(timer.seconds, 600);
  assert.equal(timer.paused, false);
  assert.ok(timer.endsAt >= marketOpenedAfter + 600000 && timer.endsAt <= Date.now() + 600000,
    'The market deadline must be ten minutes from fresh entry');
  await advanceTo(pres.getByRole('heading', { name: 'Team ranking' }));
  await pres.waitForFunction(() => window.__dealFloor.S.view.step === 4);
  for (const group of [1, 2]) {
    const row = pres.locator('#teamRankScroll tbody tr').filter({
      has: pres.getByText('Group ' + group, { exact: true }),
    });
    assert.match(await row.getByRole('rowheader').innerText(), new RegExp('^Group ' + group + ' .+'));
    assert.equal(await row.locator('.team-deal').innerText(), 'No deal');
  }
  async function revisitCase(question, answer) {
    const prompt = pres.getByText(question, { exact: true });
    const result = pres.getByRole('heading', { name: answer, exact: true });
    await advanceTo(prompt);
    await expect(result).toBeHidden();
    await advanceTo(result);
    await pause(800);
    await pres.keyboard.press('ArrowLeft');
    await expect(prompt).toBeVisible();
    await expect(result).toBeHidden();
    await advanceTo(result);
  }
  await revisitCase('What growth would justify paying $2.5B?', 'FY2025 report card');
  await revisitCase('Set a ceiling for the Netflix bid. Raise or walk away?', 'Netflix walks away');
  const start = match.getByRole('button', { name: 'Start', exact: true });
  const story = pres.getByRole('heading', { name: 'Who fills the grocery cart?' });
  await advanceTo(story);
  await pres.waitForFunction(() => window.__dealFloor.S.view.drill.stage === 'intro');
  for (const page of phones) {
    await expect(page.getByRole('heading', { name: 'DoorDash + Instacart' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeHidden();
  }
  await expect(pres.getByRole('heading', { name: 'DoorDash brings the delivery network' })).toBeVisible();
  await expect(pres.getByRole('heading', { name: 'Instacart brings the grocery aisle online' })).toBeVisible();
  await shot(pres, 'present-7-story');
  await advanceTo(pres.locator('#dtask'));
  await pres.waitForFunction(() => window.__dealFloor.S.view.step === 7 && window.__dealFloor.S.view.drill.stage === 'open');
  await expect(start).toBeVisible();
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
  const choice = pres.getByRole('heading', { name: 'Acquire', exact: true });
  await expect(choice).toHaveCSS('color', 'rgb(255, 227, 152)').catch(error => {
    appearanceFailures.push(error);
  });
  await expect(pres.locator('.grocery-verdict')).toContainText('Announced choice');
  await expect(pres.locator('.grocery-tally')).toHaveText('Class picks \u00b7 Acquire 1 \u00b7 Merge 1 \u00b7 Ally 0');
  await expect(pres.locator('#dfact')).toContainText('Shareholder and regulatory approvals are pending.');
  await match.getByRole('heading', { name: 'Matched the real deal!' }).waitFor();
  await different.getByRole('heading', { name: 'Different from the real deal' }).waitFor();
  await spectator.getByRole('heading', { name: 'Real-world answer' }).waitFor();
  for (const page of phones) {
    const feedback = page.locator('.drill-feedback');
    await feedback.getByText('Announced choice: ACQUIRE.', { exact: true }).waitFor();
    assert.match(await feedback.innerText(), /announced a proposed acquisition/i);
  }
  assert.match(await match.locator('.drill-feedback.match').innerText(), /Show this screen for candy/);
  const green = 'rgb(18, 57, 48)';
  await expect(match.locator('.drill-feedback')).toHaveCSS('background-color', green);
  for (const page of [different, spectator]) {
    await expect(page.locator('.drill-feedback')).not.toHaveCSS('background-color', green);
  }
  assert.match(await different.locator('.drill-feedback.different').innerText(), /You chose MERGE/);
  await expect(different.locator('.drill-feedback.match')).toHaveCount(0);
  await expect(spectator.locator('.drill-feedback.match')).toHaveCount(0);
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
  await pres.waitForFunction(() => window.__dealFloor.S.view.step === 8);
  await match.locator('.wrap .drill-feedback.match').waitFor();
  await pause(1600);
  await shot(pres, 'present-8-end');
  await shot(match, 'phone-wrap-match');
  await end.click();
  await pres.getByRole('dialog', { name: 'End this game?' }).waitFor();
  await shot(pres, 'present-end-confirmation');
  await pres.getByRole('button', { name: 'Keep open' }).click();
  assert.equal(await match.getByRole('heading', { name: 'Game ended' }).count(), 0);
  await pres.keyboard.press('Escape');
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
  await next.goto(base + '/present/?autostart=1');
  await next.waitForFunction(() => window.__dealFloor?.S.status === 'up' && window.__dealFloor.S.view);
  assert.notEqual(await next.evaluate(() => window.__dealFloor.S.room), room);
  assert.equal(await next.evaluate(() => window.__dealFloor.S.view.teams.length), 0);
  const earlyRoom = await next.evaluate(() => window.__dealFloor.S.room);
  const earlyPhone = await mobile.newPage(devices['iPhone 13']);
  await earlyPhone.goto(base + '/play/?r=' + earlyRoom);
  await earlyPhone.getByRole('heading', { name: 'Your group number?' }).waitFor();
  assert.equal(await next.evaluate(() => window.__dealFloor.S.view.step), 0);
  await next.locator('#endGame').click();
  await next.locator('#endDialog[open] [value="cancel"]').click();
  assert.equal(await next.evaluate(() => window.__dealFloor.S.room), earlyRoom);
  await next.keyboard.press('Escape');
  await next.locator('#endDialog[open] [value="end"]').click();
  await earlyPhone.getByRole('heading', { name: 'Game ended' }).waitFor();
  assert.equal((await (await fetch(base + '/api/room/' + earlyRoom + '/info')).json()).ended, true);
  await earlyPhone.close();
  assert.deepEqual(errors, []);
  console.log('Wrap End signed off WebSocket and polling phones and survived reload. Early Exit canceled and then ended a fresh room from Join.');
  if (appearanceFailures.length) {
    throw new AggregateError(appearanceFailures, 'Presenter reveal appearance failed');
  }
} catch (error) {
  if (errors.length) console.error('Browser page errors:', errors);
  throw error;
} finally {
  await mobile.close();
  await laptop.close();
}
