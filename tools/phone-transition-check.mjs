import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, devices } from '@playwright/test';
import { connect } from '../shared/client.js';
import { cases } from '../shared/cold-open.js';

// Pass --baseline <commit> to measure a locally available earlier phone version.
const repo = fileURLToPath(new URL('../', import.meta.url));
const baselineIndex = process.argv.indexOf('--baseline');
const baseline = baselineIndex >= 0;
if (baseline && !process.argv[baselineIndex + 1]) throw new Error('Usage: --baseline <commit>');
const revision = baseline ? execFileSync('git',
  ['rev-parse', '--verify', '--end-of-options', process.argv[baselineIndex + 1] + '^{commit}'],
  { cwd: repo, encoding: 'utf8' }).trim() : null;
const origin = 'http://127.0.0.1:18765';
for (const engine of [webkit, chromium]) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext(devices['iPhone 13']);
    const page = await context.newPage();
    const errors = [];
    let manifestRequests = 0;
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(origin + '/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/api/')) return route.fulfill({ json: { ok: true } });
      const file = path.endsWith('/') ? path + 'index.html' : path;
      if (file === '/assets/manifest.json') manifestRequests++;
      if (baseline && (file.startsWith('/play/') && file.endsWith('.js') || file === '/shared/client.js')) {
        const body = execFileSync('git', ['show', revision + ':' + file.slice(1)], { cwd: repo });
        return route.fulfill({ contentType: 'text/javascript', body });
      }
      await route.fulfill({ path: fileURLToPath(new URL('..' + file, import.meta.url)) });
    });
    await page.addInitScript(() => {
      localStorage.setItem('df-drill-ABCD', JSON.stringify({ gen: 1, step: 'acquire', picks: { acquire: { pro: 0, con: 1 } } }));
      window.sockets = [];
      window.WebSocket = class {
        constructor() {
          window.sockets.push(this);
          setTimeout(() => this.onopen?.(), 0);
        }
        send(raw) {
          this.out = JSON.parse(raw);
          (this.history ||= []).push(this.out);
          this.sends = this.history.length;
        }
        close() { this.closed = true; }
        receive(view) { this.onmessage({ data: JSON.stringify({ t: 'view', view }) }); }
        ack(ok = false) { this.onmessage({ data: JSON.stringify({ t: 'ack', rid: this.out.rid, ok, reason: ok ? '' : 'Poll closed' }) }); }
      };
    });
    await page.goto(origin + '/play/?r=ABCD');
    await page.waitForFunction(() => window.sockets.length === 1);
    async function enter(code) {
      for (const letter of code) await page.getByRole('button', { name: letter, exact: true }).click();
      await page.waitForURL(origin + '/play/?r=' + code);
    }
    if (!baseline) {
      await page.getByRole('button', { name: 'Exit', exact: true }).click();
      await enter('ABCD');
      await page.waitForFunction(() => window.sockets.length === 2);
      const stale = await page.evaluate(() => {
        window.sockets[0].receive({ gen: 9, seq: 99, phase: 'join', screen: 'group' });
        return [window.sockets[0].closed, window.__dfView];
      });
      assert.deepEqual(stale, [true, null]);
    }
    const sendView = (view) => page.evaluate((v) => window.sockets.at(-1).receive(v), view);
    const scenario = Object.keys(cases)[0];
    const choice = Object.keys(cases[scenario].choices)[0];
    await page.evaluate(({ scenario, choice }) => {
      window.sockets.at(-1).receive({ gen: 1, seq: 1, phase: 'join', screen: 'coldOpen', coldOpen: { scenario, stage: 'vote1', choice } });
    }, { scenario, choice });
    await page.getByText(/Response recorded/).waitFor();
    if (!baseline) {
      await page.evaluate(() => window.sockets.at(-1).onclose({ code: 1006 }));
      await page.waitForFunction(() => window.sockets.length === 3);
      await sendView({ gen: 1, seq: 1, phase: 'join', screen: 'coldOpen', coldOpen: { scenario, stage: 'vote1', choice } });
      await page.getByText(/Response recorded/).waitFor();
    }
    const receipt = await page.evaluate(() => {
      window.dispatchEvent(new PointerEvent('pointerdown'));
      window.sockets.at(-1).receive({ gen: 1, seq: 2, phase: 'join', screen: 'group' });
      return document.body.textContent.includes('Response recorded');
    });
    if (!baseline) assert.equal(receipt, false, engine.name() + ': poll receipt persisted after lobby view');
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
    await sendView({ gen: 1, seq: 3, phase: 'drill', screen: 'drill', drill: { stage: 'open' } });
    await page.locator('.dcard.pro.sel').waitFor();
    await page.locator('.dcard.con.sel').waitFor();
    if (!baseline) await page.getByRole('button', { name: 'How to play', exact: true }).click();
    await sendView({ gen: 1, seq: 4, phase: 'drill', screen: 'drill',
      drill: { stage: 'released', sent: true, answer: 'acquire', final: 'acquire' } });
    if (!baseline) {
      assert.ok(await page.locator('#phoneHelp[open]').isVisible());
      assert.equal(await page.locator('.drill-celebration').count(), 0);
      await page.getByRole('button', { name: 'Back to game', exact: true }).click();
    }
    await page.getByText('You called it!').waitFor();
    const flash = await page.evaluate(() => {
      window.sockets.at(-1).receive({ gen: 1, seq: 5, phase: 'wrap', screen: 'wrap',
        drill: { sent: true, answer: 'acquire', final: 'acquire' } });
      return !!document.querySelector('.drill-celebration');
    });
    if (!baseline) assert.equal(flash, false, engine.name() + ': reward persisted during wrap');
    await sendView({ gen: 1, seq: 6, phase: 'wrap', screen: 'ended' });
    await page.getByRole('button', { name: 'Join another game' }).click();
    await page.waitForURL(origin + '/play/');
    const manifest = baseline && page.waitForResponse((r) => r.url().endsWith('/assets/manifest.json'));
    await enter('WXYZ');
    if (manifest) await manifest;
    await page.waitForFunction((n) => window.sockets.length === n, baseline ? 2 : 4);
    if (!baseline) {
      const poll = { gen: 1, seq: 1, phase: 'join', screen: 'coldOpen', coldOpen: { scenario, stage: 'vote1', choice: null } };
      await sendView(poll);
      const button = page.locator('.phone-case button').first();
      await button.waitFor();
      const count = await button.evaluate((el) => {
        el.click();
        el.click();
        return window.sockets.at(-1).sends;
      });
      assert.equal(count, 1);
      await page.evaluate(() => window.sockets.at(-1).ack());
      await page.getByText('Poll closed', { exact: true }).waitFor();
      await button.press('Enter');
      // The receipt can arrive after the ACK. Every choice the student can still see must work.
      await page.evaluate(() => window.sockets.at(-1).ack(true));
      const choices = page.locator('.phone-case button');
      await choices.first().click();
      assert.equal(await page.evaluate(() => window.sockets.at(-1).sends), 2);
      await choices.nth(1).click();
      await page.waitForFunction(() => window.sockets.at(-1).out.choice === 'merge');
      await choices.nth(2).click();
      await page.evaluate(() => window.sockets.at(-1).ack(true));
      await page.waitForFunction(() => window.sockets.at(-1).out.choice === 'team');
      assert.deepEqual(await page.evaluate(() => window.sockets.at(-1).history.map(m => m.choice)), ['buy', 'buy', 'merge', 'team']);
      await sendView({ gen: 1, seq: 2, phase: 'join', screen: 'group' });
      await page.evaluate(() => window.sockets.at(-1).ack());
      assert.equal(await page.locator('.toast').count(), 0);
      assert.equal(manifestRequests, 1);
      assert.deepEqual(errors, []);
      const practiceClosed = await page.evaluate(async () => {
        const { connect } = await import('/play/localroom.js');
        const options = {room: 'MOCK', dev: 'fixture', onState() {}};
        const old = connect(options);
        const oldControls = window.__lr;
        old.close();
        const resumed = connect(options);
        try {
          const join = { t: 'join', grp: 2 };
          return [(await old.send(join)).ok, (await old.admin({op:'end'})).ok, oldControls.send(join).ok,
            (await resumed.send(join)).ok];
        } finally { resumed.close(); }
      });
      assert.deepEqual(practiceClosed, [false, false, false, true]);
      // An unsuccessful load should retry. Concurrent and successful calls reuse one request.
      let attempts = 0;
      await page.route('**/assets/manifest.json', route => {
        attempts++;
        return attempts === 1 ? route.fulfill({ status: 503, body: 'Busy' }) : route.fulfill({ json: {} });
      });
      const recovered = await page.evaluate(async () => {
        const { loadManifest } = await import('/play/art.js?fixture=initial-outage');
        const first = await loadManifest();
        const [retry, concurrent] = await Promise.all([loadManifest(), loadManifest()]);
        return first === null && retry !== null && retry === concurrent && retry === await loadManifest();
      });
      assert.ok(recovered);
      assert.equal(attempts, 2);
      // Leave the socket ACK outstanding. The same intent still owns the rejection
      // when the transport falls back to HTTP after the picker becomes available.
      let retriedId;
      await page.route('**/api/room/WXYZ/msg', route => {
        retriedId = route.request().postDataJSON().msg.id;
        return route.fulfill({ json: { ok: false, reason: 'Group is full. Pick another group.' } });
      });
      await page.locator('.gbtn').first().click();
      const firstId = await page.evaluate(() => window.sockets.at(-1).out.id);
      await page.getByText('Group is full. Pick another group.', { exact: true }).waitFor({ timeout: 10000 });
      assert.ok(firstId);
      assert.equal(retriedId, firstId);
      // Following a bad link must leave the last working room available as a shortcut.
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('df-room')).code), 'WXYZ');
      await page.goto(origin + '/play/?r=MISS');
      await page.waitForFunction(() => window.sockets.length === 1);
      await page.evaluate(() => window.sockets[0].onclose({ code: 4001 }));
      await page.getByRole('button', { name: 'Type the 4 letters' }).press('Enter');
      await page.waitForURL(origin + '/play/');
      assert.equal(await page.locator('.rejoin').allTextContents().then(labels => labels.join('')), 'Back to room WXYZ');
    }
    console.log(engine.name() + ': ' + manifestRequests + ' manifest requests; stale receipt=' + receipt + ', stale reward=' + flash);
  } finally {
    await browser.close();
  }
}

if (!baseline) {
  let resolveOldPoll;
  let postSignal;
  let posts = 0;
  const views = [];
  const gone = [];
  const conn = connect({
    room: 'ABCD', dev: 'test-phone', WebSocket: null, postTimeoutMs: 25,
    onState: (view) => views.push(view), onGone: (reason) => gone.push(reason),
    fetch(url, init) {
      if (url.endsWith('/msg')) {
        posts++;
        postSignal = init.signal;
        return new Promise(() => {});
      }
      return new Promise((resolve) => { resolveOldPoll = resolve; });
    },
  });
  const pending = conn.send({ t: 'join', grp: 1 });
  conn.close();
  resolveOldPoll({ status: 404, json: async () => ({ reason: 'No such room.' }) });
  assert.deepEqual(await pending, { ok: false, reason: 'Closed.' });
  assert.equal(postSignal.aborted, true);
  assert.equal(posts, 1);
  assert.deepEqual(views, []);
  assert.deepEqual(gone, []);
  console.log('Closed long-poll connection discarded late replies and stopped POST retries');
}
