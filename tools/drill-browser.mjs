import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit, devices } from '@playwright/test';

// Run against a disposable local mini-host. Each phone has its own device ID and storage.
const base = new URL(process.argv[2] || 'http://127.0.0.1:8787');
assert.ok(['127.0.0.1','localhost'].includes(base.hostname));
const out = process.argv[3];
if (out) await mkdir(out, {recursive:true});
const desktop = await chromium.launch();
const mobile = await webkit.launch();
const shot = (page, name) => out && page.screenshot({path:out + '/' + name + '.png'});
const errors = [];
const watch = page => {
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
};
try {
  const host = await desktop.newPage({viewport:{width:1280,height:720}});
  watch(host);
  await host.goto(new URL('/present/?autostart=1', base).href);
  const ready = () => host.waitForFunction(() => window.__dealFloor?.S.status === 'up' && window.__dealFloor.S.view);
  await ready();
  const room = await host.evaluate(() => window.__dealFloor.S.room);
  const url = new URL('/play/?r=' + room,base).href;
  async function phone({poll = false, reduced = false} = {}) {
    const p = await mobile.newPage({...devices['iPhone 13'], reducedMotion:reduced ? 'reduce' : 'no-preference'});
    watch(p);
    await p.addInitScript(poll => {
      if (poll) {
        window.WebSocket = undefined;
        Object.defineProperty(window,'localStorage',{get(){ throw new Error('Storage unavailable'); }});
      }
      new MutationObserver(changes => {
        for (const c of changes) for (const n of c.addedNodes) {
          if (n.classList?.contains('drill-celebration')) {
            sessionStorage.saw = String(Number(sessionStorage.saw || 0) + 1);
          }
        }
      }).observe(document, {subtree:true, childList:true});
    },poll);
    await p.goto(url);
    await p.waitForFunction(() => window.__dfView);
    return p;
  }
  const seated = await phone();
  await seated.locator('.gbtn').first().tap();
  await seated.waitForFunction(() => window.__dfView.me);
  await host.evaluate(() => window.__dealFloor.goStep(7));
  const stage = value => host.locator('.s7[data-stage="' + value + '"]').waitFor();
  const refreshHost = async value => {
    await host.reload();
    await ready();
    await stage(value);
    assert.equal(await host.evaluate(() => window.__dealFloor.S.room), room);
  };
  await stage('intro');
  const winner = await phone();
  await winner.reload();
  await winner.getByText(/Your ballot opens here/).waitFor();
  assert.equal(await winner.getByRole('button',{name:'Start',exact:true}).count(),0);
  await refreshHost('intro');
  await host.keyboard.press('j');
  assert.equal(await host.locator('#joinbox').isVisible(),false);
  assert.equal(await host.locator('#qr2').count(),0);
  const story = await host.locator('.grocery-story').innerText();
  assert.doesNotMatch(story,/announced|premium|per share|approvals pending/i);
  const storyFit = await host.locator('.grocery-copy').evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });
  assert.ok(storyFit);
  await shot(host,'projector-story');
  await host.waitForTimeout(850);
  await host.keyboard.press('ArrowRight');
  await stage('open');
  assert.equal(new URL(await host.locator('#qr2').getAttribute('title')).searchParams.get('r'),room);
  await refreshHost('open');
  const late = await phone({poll:true,reduced:true});
  const wrong = await phone();
  const observer = await phone();
  async function cast(page, idx) {
    const click = loc => loc.evaluate(el => el.click());
    await click(page.getByRole('button',{name:'Start',exact:true}));
    for (const k of ['acquire','merge','ally']) {
      const step = page.locator('.step-' + k);
      await click(step.locator('.dcard.pro').first());
      await click(step.locator('.dcard.con').last());
      await click(page.locator('.dock button'));
    }
    await click(page.locator('.screen.final .kbtn').nth(idx));
    await page.getByRole('heading',{name:'Sent!'}).waitFor();
  }
  await Promise.all([cast(winner,0),cast(late,0),cast(wrong,1)]);
  await host.waitForFunction(() => window.__dealFloor.S.view.drill.sent === 3);
  await shot(host,'projector-ballot');
  await host.keyboard.press('ArrowRight');
  await host.locator('#dtask.debrief').waitFor();
  await late.getByRole('button',{name:'How to play'}).tap();
  await host.waitForTimeout(850);
  await host.keyboard.press('ArrowRight');
  await stage('released');
  await winner.locator('.drill-celebration').waitFor();
  await shot(winner,'phone-celebration');
  await late.waitForFunction(()=>window.__dfView?.drill?.stage === 'released');
  assert.equal(await late.locator('.drill-celebration').count(),0);
  await late.getByRole('button',{name:'Back to game'}).tap();
  await late.locator('.drill-celebration').waitFor();
  assert.equal(await late.locator('.drill-celebration > div').evaluate(el=>getComputedStyle(el).animationName),'none');
  const gold = await host.locator('.s7 .grocery-verdict h1#dtask.answer').evaluate(el => {
    const rect = el.getBoundingClientRect();
    const sheet = [...document.styleSheets].find(s => s.href?.endsWith('/present/game-refresh.css'));
    return {stylesheet:sheet?.href, rules:sheet?.cssRules.length, color:getComputedStyle(el).color, glow:getComputedStyle(el).textShadow,
      dx:Math.abs(rect.x + rect.width / 2 - innerWidth / 2), dy:Math.abs(rect.y + rect.height / 2 - innerHeight / 2)};
  });
  assert.ok(gold.rules > 0, 'DoorDash stylesheet loaded and parsed');
  console.log('Computed projector heading:', gold);
  assert.equal(gold.color,'rgb(255, 227, 152)');
  assert.notEqual(gold.glow,'none');
  assert.ok(gold.dx < 2 && gold.dy < 2, JSON.stringify(gold));
  await shot(host,'projector-announcement');
  await Promise.all([winner,late].map(p=>p.locator('.drill-celebration').waitFor({state:'detached'})));
  await shot(winner,'phone-reward');
  await winner.locator('.drill-feedback summary').tap();
  await winner.getByText(/Your reasons for and against/).first().waitFor();
  await wrong.locator('.drill-feedback.different').waitFor();
  await seated.getByText(/You did not submit/).waitFor();
  await observer.getByText(/Observing this case/).waitFor();
  const backgrounds = await Promise.all([winner,late,wrong,seated,observer].map(p =>
    p.locator('.drill-feedback').evaluate(el => getComputedStyle(el).backgroundColor)));
  assert.deepEqual(backgrounds, ['rgb(18, 57, 48)', 'rgb(18, 57, 48)', 'rgb(72, 27, 49)', 'rgb(32, 22, 72)', 'rgb(32, 22, 72)']);
  console.log('Computed phone result backgrounds:', backgrounds);
  await refreshHost('released');
  await Promise.all([winner,late].map(async p => {
    await p.reload();
    await p.locator('.drill-feedback.match').waitFor();
  }));
  await host.waitForTimeout(850);
  await host.keyboard.press('ArrowRight');
  await Promise.all([winner,late].map(p=>p.locator('.wrap .drill-feedback.match').waitFor()));
  await winner.getByText('Your room made no deals.').waitFor();
  const counts = await Promise.all([winner,late,wrong,seated,observer].map(p=>p.evaluate(()=>Number(sessionStorage.saw || 0))));
  assert.deepEqual(counts,[1,1,0,0,0]);
  const demo = await desktop.newPage();
  watch(demo);
  await demo.goto(new URL('/present/?demo=7',base).href);
  await demo.locator('.grocery-story').waitFor();
  await demo.keyboard.press('ArrowRight');
  await demo.locator('#qr2 img').waitFor();
  await demo.reload();
  await demo.locator('#qr2 img').waitFor();
  await demo.keyboard.press('ArrowRight');
  await demo.locator('#dtask.debrief').waitFor();
  await demo.waitForTimeout(850);
  await demo.keyboard.press('ArrowRight');
  await demo.locator('.grocery-release').waitFor();
  await demo.reload();
  await demo.locator('.grocery-release').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: story and closed phones; same-room QR; intro/open/released host reloads; two matching phones (WebSocket and polling, including reduced motion); three nonmatching states; personal reasons; durable reward after reload and no-deal wrap. Celebration counts:',counts);
} finally {
  await Promise.all([desktop.close(),mobile.close()]);
}
