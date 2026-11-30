// Pass the URL of a disposable loopback mini-host with its own --state directory.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const origin = new URL(process.argv[2]);
assert.ok(['localhost','127.0.0.1'].includes(origin.hostname));
const output = resolve(process.argv[3] || 'test-results/cold-open');
await mkdir(output, { recursive:true });
const browser = await chromium.launch();
const errors = [];

async function exercise(reduced) {
  const motion = reduced ? 'reduce' : 'no-preference';
  const context = await browser.newContext({ reducedMotion:motion, viewport:{width:1280,height:720} });
  const p = await context.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(...args) {
        super(...args);
        if (this.url.includes('/api/room/')) window.roomSocket = this;
      }
    };
    window.clipEvents = [];
    // "playing" can fire again after buffering during a single playback.
    for (const event of ['play','ended']) document.addEventListener(event, e => {
      if (e.target.closest?.('#storyArt')) window.clipEvents.push(event);
    }, true);
  });
  const shot = name => p.screenshot({path:resolve(output, motion + '-' + name + '.png')});
  const key = k => p.keyboard.press(k);
  const stage = name => expect(p.locator('.cold-board')).toHaveAttribute('data-phase', name);
  const counts = values => expect(p.locator('.poll-row b')).toHaveText(values.map(String));
  const time = () => p.evaluate(() => window.__dealFloor.S.view.coldOpen.voteEndsAt);
  const timerChanged = deadline => p.waitForFunction(n => window.__dealFloor.S.view.coldOpen.voteEndsAt === n, deadline);
  const settled = () => p.locator('.cold-board').evaluate(el => Promise.all(el.getAnimations({subtree:true})
    .map(anim => anim.finished.catch(() => {}))));
  await p.goto(new URL('/present/?go=1',origin).href);
  await expect(p.locator('#opening')).toHaveAttribute('data-slide','ridgeline');
  await expect(p.locator('#coldBackCue')).toBeHidden();
  await expect(p.locator('#presentNav')).toContainText('F Full screen');
  await expect(p.getByRole('button',{name:/^(Back|Next)$/i})).toHaveCount(0);
  await key(reduced ? 'PageDown' : 'ArrowRight');
  const clip = p.locator('#storyArt video');
  await p.waitForFunction(() => document.querySelector('#storyArt video')?.currentTime > .1);
  assert.deepEqual(await clip.evaluate(v => [v.muted,v.playsInline,v.loop]),[true,true,false]);
  await expect(p.locator('#coldBackCue')).toBeVisible();
  await shot('fizz-playing');
  await p.waitForFunction(() => document.querySelector('#storyArt video')?.ended);
  await p.waitForTimeout(500);
  assert.equal(await clip.evaluate(v => v.ended && v.paused && Math.abs(v.duration-v.currentTime)<.05),true);
  assert.deepEqual(await p.evaluate(() => window.clipEvents),['play','ended']);
  await shot('fizz-last-frame');
  await key('PageDown');
  if (reduced) {
    await p.evaluate(() => {
      const play = HTMLVideoElement.prototype.play;
      HTMLVideoElement.prototype.play = function () {
        if (!this.closest('#storyArt')) return play.call(this);
        HTMLVideoElement.prototype.play = play;
        return Promise.reject(new DOMException('Playback blocked', 'NotAllowedError'));
      };
    });
  }
  await key('PageUp');
  if (reduced) {
    await expect(p.getByRole('button',{name:'Play pour'})).toBeVisible();
    await p.locator('#pourBtn').focus();
    await key('Enter');
  }
  await p.waitForFunction(() => window.clipEvents.filter(e => e === 'play').length === 2 &&
    document.querySelector('#storyArt video')?.currentTime > .1);
  await expect(p.locator('#pourBtn')).toBeHidden();
  await key('PageDown');
  await key('PageDown');
  await key('PageDown');
  await stage('vote1');
  await key('f');
  await p.waitForFunction(() => !!document.fullscreenElement);
  await key('f');
  await p.waitForFunction(() => !document.fullscreenElement);
  await key('Escape');
  await expect(p.locator('#endDialog')).toBeVisible();
  await key('Escape');
  await expect(p.locator('#endDialog')).toBeHidden();
  const room = await p.evaluate(() => window.__dealFloor.S.room);
  const url = new URL('/play/?r=' + room, origin).href;
  const phone = await browser.newPage();
  await phone.goto(url);
  async function choose(page, label) {
    const button = page.getByRole('button',{name:label,exact:true});
    await expect(button).toBeVisible();
    // The phone guards against accidental taps immediately after a screen change.
    await page.waitForTimeout(1100);
    await button.click();
  }
  for (const round of [1,2]) {
    const expectedDuration = round === 1 ? 120000 : 90000;
    const deadline = await time();
    const remaining = deadline - Date.now();
    assert.ok(remaining > expectedDuration - 15000 && remaining <= expectedDuration + 500);
    const qr = p.locator('#coldQR');
    const mounted = await qr.elementHandle();
    await expect(qr).toHaveAttribute('title',url);
    await expect(qr.locator('img')).toBeVisible();
    await expect(p.locator('#pollUrl')).toHaveText(url);
    await expect(p.locator('#pollUrl')).toHaveAttribute('href',url);
    const q = await qr.boundingBox(), link = await p.locator('#pollUrl').boundingBox();
    assert.ok(link.y >= q.y + q.height && link.x + link.width <= 1280);
    await p.locator('#moreVote').click();
    await timerChanged(deadline + 30000);
    await key('-');
    await timerChanged(deadline);
    await key('PageUp');
    await stage('vote'+round);
    await counts([0,0,0]);
    const empty = reduced && round === 2;
    if (!empty) {
      const firstChoice = round === 1 ? 'Buy the drink brand' : 'Team up on distribution';
      await choose(phone,firstChoice);
      await counts(round === 1 ? [1,0,0] : [0,0,1]);
      const bar = p.locator(round === 1 ? '#bar-buy' : '#bar-team');
      assert.equal(await bar.evaluate(el => el.firstElementChild.getAnimations().length > 0),!reduced);
      await shot('vote'+round+'-arrival');
      const reconnect = !reduced && round === 1;
      if (reconnect) {
        await settled();
        await context.setOffline(true);
        await p.evaluate(() => window.roomSocket.close());
        await p.waitForFunction(() => window.__dealFloor.S.status === 'reconnecting');
      }
      // The phone replaces its buttons with a receipt. Exercise the same device's
      // supported revote over the real room protocol.
      const reply = await phone.evaluate(async ({room, round}) => {
        const {getDeviceId} = await import('/shared/client.js');
        return (await fetch('/api/room/'+room+'/msg', {method:'POST',headers:{'content-type':'text/plain'},
          body:JSON.stringify({dev:getDeviceId(),msg:{t:'coldOpenVote',round,choice:'merge'}})})).json();
      }, {room,round});
      assert.equal(reply.ok,true);
      if (reconnect) {
        await counts([1,0,0]);
        await context.setOffline(false);
      }
      await counts([0,1,0]);
      if (reconnect) {
        assert.equal(await p.locator('.vote-change').evaluateAll(nodes => nodes.some(el => el.getAnimations().length)),false,
          'catching up after a disconnect should restore the tally quietly');
      } else if (!reduced) {
        await expect(bar.locator('.vote-change')).toHaveText('-1');
        await expect(p.locator('#bar-merge .vote-change')).toHaveText('+1');
      }
      await expect(p.locator('#coldTotal')).toHaveText('1 response');
      if (round === 1) {
        const second = await browser.newPage();
        await second.goto(url);
        await choose(second,firstChoice);
        await counts([1,1,0]);
        await second.close();
      }
      await settled();
      await shot('vote'+round+'-settled');
    }
    assert.equal(await mounted.evaluate(el => el.isConnected),true);
    // Identical snapshots must preserve the board and leave settled indicators still.
    await p.evaluate(() => window.__dealFloor.applyView(window.__dealFloor.S.view));
    assert.equal(await mounted.evaluate(el => el.isConnected),true);
    assert.equal(await p.locator('.vote-change').evaluateAll(nodes => nodes.some(el => el.getAnimations().length)),false);
    if (empty) {
      for (let i=1;i<=2;i++) {
        await p.locator('#lessVote').click();
        await timerChanged(deadline - i*30000);
      }
      await p.waitForFunction(() => window.__dealFloor.S.view.coldOpen.stage === 'results2', null, {timeout:35000});
    } else {
      await key('PageDown');
    }
    await stage('results'+round);
    await expect(p.getByText('Voting ended',{exact:true})).toBeVisible();
    if (empty) {
      await expect(p.getByText('No votes this round.')).toBeVisible();
      await expect(p.locator('.podium')).toHaveCount(0);
    } else {
      await expect(p.locator('.podium b')).toHaveText(round === 1 ? ['First (tie)','First (tie)','Third'] :
        ['First','Second (tie)','Second (tie)']);
      const name = await p.locator('.podium').first().evaluate(el => getComputedStyle(el).animationName);
      assert.equal(name,reduced ? 'none' : round === 1 ? 'rise-step' : 'lift-step');
      if (!reduced) {
        await p.waitForTimeout(260);
        await shot('results'+round+'-rising');
      }
    }
    await settled();
    await shot('results'+round+(empty ? '-empty' : '-placements'));
    await key('ArrowRight');
    if (round === 1) { await stage('evidence'); await key('PageDown'); await stage('vote2'); }
  }
  await stage('comparison');
  await expect(p.locator('.cold-board td')).toHaveText(reduced ? ['1','0','1','0','0','0'] : ['1','0','1','1','0','0']);
  const pair = p.locator('.cold-board tbody tr').first().locator('td span');
  assert.deepEqual(await pair.evaluateAll(nodes => nodes.map(el => getComputedStyle(el).animationName)),
    reduced ? ['none','none'] : ['compare-pair','compare-pair']);
  if (!reduced) {
    await p.waitForTimeout(180);
    await shot('comparison-converging');
  }
  await settled();
  await shot('comparison');
  await key('PageDown');
  await expect(p.locator('#startBtn')).toBeVisible();
  await key('PageDown');
  await expect(p.locator('#qr')).toHaveAttribute('title',url);
  await expect(p.locator('#presentNav')).toBeHidden();
  await expect(p.locator('#hint')).toBeVisible();
  await expect(p.getByRole('button',{name:/^(Back|Next)$/i})).toHaveCount(0);
  await p.waitForFunction(() => Number(getComputedStyle(document.querySelector('.s0h')).opacity) >= .99);
  await shot('game-hints');
  await phone.close();
  await context.close();
  console.log(motion + ' passed');
}
try {
  await exercise(false);
  await exercise(true);
  assert.deepEqual(errors,[]);
  console.log(output);
} finally { await browser.close(); }
