// Runs against source files, without a server, room, or network access.
// node tools/presenter-scene-lifetime.mjs [--baseline <commit>]
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = new URL('../', import.meta.url);
const baselineIndex = process.argv.indexOf('--baseline');
if (baselineIndex >= 0 && !process.argv[baselineIndex + 1]) throw new Error('Usage: --baseline <commit>');
const baseline = baselineIndex < 0 ? null : execFileSync('git', ['rev-parse', '--verify', '--end-of-options',
  process.argv[baselineIndex + 1] + '^{commit}'], {cwd:fileURLToPath(root), encoding:'utf8'}).trim();
const require = createRequire(import.meta.url);
const vendor = {
  'assets/vendor/gsap.min.js': require.resolve('gsap/dist/gsap.min.js'),
  'assets/vendor/qrcode.min.js': require.resolve('qrcodejs2/qrcode.min.js'),
};
const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
const failures = [];
const origin = 'http://presenter.test';
const mockClient = `
  export const getDeviceId = () => 'fixture';
  let count = 0;
  export const createRoom = async () => {
    if (location.search.includes('fixtureRefusal')) throw {reason:'Room unavailable. Try again.'};
    return {room:++count === 1 ? 'TEST' : 'NEXT', key:'fixture'};
  };
  export function connect(opts) {
    (window.connections ||= []).push(opts);
    return {admin: async msg => {
      (window.commands ||= []).push(msg);
      if (msg.op === 'end') sessionStorage.fixtureEnd = opts.room;
      return {ok:true};
    }, close(){}};
  }`;

async function open(config, query, preboot) {
  const page = await browser.newPage(config);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    let path = url.pathname.slice(1);
    if (path.endsWith('/')) path += 'index.html';
    if (preboot && path === 'present/present.js') await gate;
    if (/^api\/room\/\w+\/info$/.test(path)) return route.fulfill({status:404, json:{ok:false,reason:'No such room.'}});
    if (path === 'shared/client.js') return route.fulfill({contentType:'text/javascript', body:mockClient});
    if (!/^(present|assets|shared)\//.test(path)) return route.abort();
    if (baseline && /^present\/.*\.(js|css|html)$/.test(path)) {
      const contentType = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
      return route.fulfill({contentType, body:execFileSync('git', ['show',baseline + ':' + path], {cwd:fileURLToPath(root)})});
    }
    const file = vendor[path] || fileURLToPath(new URL(path, root));
    return existsSync(file) ? route.fulfill({path:file}) : route.fulfill({status:404, body:''});
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({time:new Date('2026-01-01T12:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T12:00:01Z'));
  const loaded = page.goto(origin + '/present/' + query);
  if (preboot) {
    try {
      await page.locator('#startBtn').waitFor({state:'attached'});
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#stage')).position === 'absolute', null, {polling:20});
      await preboot(page);
    } finally { release(); await loaded; }
  } else await loaded;
  await page.waitForFunction(() => !!window.__dealFloor, null, {polling:50});
  await page.evaluate(() => {window.D = window.__dealFloor;});
  return {page, errors};
}
async function check(config, name, query, run) {
  const {page, errors} = await open(config, query);
  try { await run(page); assert.deepEqual(errors, []); console.log('PASS', name); }
  catch (e) { failures.push(name); console.error('FAIL', name, e.message); }
  finally {await page.close();}
}
async function market(page) {
  await page.clock.runFor(1200);
  await page.evaluate(() => {
    const view = structuredClone(D.S.view);
    let id = Math.max(0, ...view.events.map(e => e.id));
    view.events.push(...[
      {type:'blocked', a:'nike', b:'skims'}, {type:'offer', from:'nike', to:'skims', kind:'buy'},
      {type:'clock', delta:30}, {type:'blocked', a:'nike', b:'skims'},
    ].map(ev => ({...ev, id:++id})));
    D.applyView(view);
  });
  await page.clock.runFor(32);
  assert.equal(await page.locator('#fx .gavel').count(), 1);
}
async function watch(page, step, selector) {
  await page.evaluate(({step, selector}) => {
    D.goStep(step);
    const mounted = document.querySelector(selector);
    window.badFrames = [];
    function sample(t) {
      const text = document.querySelector('#screen').innerText.slice(0,60);
      const fx = document.querySelector('#fx').firstElementChild?.className;
      const clip = Array.from(document.querySelectorAll('#motion video')).find(v => getComputedStyle(v).display !== 'none');
      const shake = gsap.getProperty('#screen', 'x') || gsap.getProperty('#screen', 'y');
      if (!mounted?.isConnected || fx || clip || shake || document.querySelector('#toast.on')) {
        if (badFrames.length < 5) badFrames.push({t, text, fx, shake, clip:clip?.src, toast:document.querySelector('#toast.on')?.innerText});
      }
      requestAnimationFrame(sample);
    }
    sample(performance.now());
  }, {step, selector});
  await page.clock.runFor(2300);
  assert.deepEqual(await page.evaluate(() => badFrames), []);
}
try {
  for (const config of [{viewport:{width:1280,height:720}, reducedMotion:'no-preference'},
    {viewport:{width:640,height:360}, reducedMotion:'reduce'}]) {
    const test = (name, q, fn) => check(config, config.reducedMotion + ' ' + name, q, fn);
    {
      let classic, status;
      const {page} = await open(config, '', async p => {
        classic = await p.locator('#startBtn').isVisible();
        status = await p.evaluate(() => getComputedStyle(document.body, '::before').content);
      });
      const name = config.reducedMotion + ' delayed module first paint';
      if (classic || !/Loading/i.test(status) || !await page.locator('#opening').isVisible()) {
        failures.push(name); console.error('FAIL', name, {classic,status});
      } else console.log('PASS', name);
      await page.close();
    }
    await test('reused motion clip and missing GSAP', '?demo=3', async p => {
      const result = await p.evaluate(async () => {
        const fx = await import('/present/fx.js');
        const v = document.querySelector('video[src$="blocked.webm"]');
        let reject;
        v.play = () => new Promise((_, r) => { reject = r; });
        fx.playMotion('motion.blocked', 100, 200, 300, 400);
        v.play = async () => {};
        fx.playMotion('motion.blocked', 200, 200, 300, 400);
        reject(Error('superseded'));
        await Promise.resolve();
        const afterReject = v.style.display;
        v.dispatchEvent(new Event('ended'));
        const afterEnded = v.style.display;
        const gsap = window.gsap;
        window.gsap = undefined;
        try { fx.ring(1,2,'red'); fx.popIcon('x',1,2,4); } finally { window.gsap = gsap; }
        return [afterReject, afterEnded, document.querySelector('#fx').childElementCount];
      });
      assert.deepEqual(result, ['block','block',0]);
    });
    await test('join QR to rules', '?demo=0', async p => {
      await p.clock.runFor(1200);
      assert.ok(await p.locator('#qr canvas,#qr img').count());
      await watch(p, 2, '.s2');
    });
    await test('blocked market to reveal', '?demo=3', async p => {
      await market(p);
      await watch(p, 4, '.s4,.s4r');
    });
    await test('queued market batch after immediate revisit', '?demo=3', async p => {
      await market(p);
      await p.evaluate(() => D.goStep(2));
      await watch(p, 3, '.s3');
    });
    await test('reveal score and stamp to mirror', '?demo=4', async p => {
      await p.clock.runFor(1500);
      assert.ok(await p.locator('#stampbox').count());
      // Skip the running build exactly as a presenter can, firing its stamp FX.
      await p.evaluate(() => D.next());
      await watch(p, 5, '.shoe-case');
    });
    await test('last reveal to ranking during stamp', '?demo=4', async p => {
      await p.evaluate(() => D.goStep(4, {revealIdx:D.S.view.deals.length - 1}));
      await p.clock.runFor(1500);
      await p.evaluate(() => D.next());
      await p.clock.runFor(610);
      // The skip guard has expired while stamp/confetti media is still up.
      await p.evaluate(() => D.next());
      assert.equal(await p.locator('.s4r').count(), 1);
      assert.equal(await p.locator('#fx > *, #motion video[style*="display: block"]').count(), 0);
      assert.equal(await p.evaluate(() => gsap.getProperty('#screen','x')), 0);
      await p.clock.runFor(600);
      assert.equal(await p.locator('.s4r').count(), 1);
    });
    await test('Back from ranking restores the finished score quietly', '?demo=4&deal=end', async p => {
      await p.keyboard.press('ArrowLeft');
      const state = await p.evaluate(() => {
        const order = D.S.view.deals.slice().sort((a,b) => a.score.value - b.score.value ||
          String(a.id).localeCompare(String(b.id), undefined, {numeric:true}));
        const score = order[D.S.revealIdx].score.value;
        return {expected:score, shown:Number(document.querySelector('#vnum').textContent.replace('−','-')),
          effects:document.querySelector('#fx').childElementCount};
      });
      assert.notEqual(state.expected, 0);
      assert.equal(state.shown, state.expected);
      assert.equal(state.effects, 0);
    });
    await test('ranking follows a stamp mid-shake', '?demo=4', async p => {
      await p.clock.runFor(2000);
      await p.evaluate(async () => {
        // Finish the real running card build, then take the remote ranking signal.
        const {finishTl} = await import('/present/screens.js');
        finishTl();
      });
      await p.clock.runFor(96);
      assert.ok(await p.evaluate(() => Math.abs(gsap.getProperty('#screen','x')) > 0));
      await p.evaluate(() => {
        const v = structuredClone(D.S.view);
        v.events.push({id:Math.max(0,...v.events.map(ev => ev.id))+1,type:'reveal',deal:'all'});
        D.applyView(v);
      });
      assert.ok(await p.locator('.s4r').count());
      for (const ms of [0,16,160]) {
        if (ms) await p.clock.runFor(ms);
        assert.deepEqual(await p.evaluate(() => [gsap.getProperty('#screen','x'), gsap.getProperty('#screen','y'),
          document.querySelector('#fx').childElementCount]), [0,0,0]);
      }
    });
    await test('delayed batch across return, new event survives', '?demo=3', async p => {
      await p.evaluate(() => {
        const v = structuredClone(D.S.view);
        let id = Math.max(...v.events.map(ev => ev.id), 0);
        v.events.push({type:'vote',id:++id},{type:'clock',id:++id,delta:99});
        D.applyView(v);
        D.goStep(5); D.goStep(3);
        v.events.push({type:'offer',id:++id, from:'nike',to:'skims',kind:'buy'});
        D.applyView(v);
      });
      await p.clock.runFor(48);
      assert.equal(await p.locator('.orb').count(), 1);
      await p.clock.runFor(440);
      assert.equal(await p.locator('#toast.on').count(), 0);
    });
    await test('old market event first delivered on a later visit', '?demo=3', async p => {
      await p.evaluate(() => { window.oldTime = D.S.view.now; });
      await p.clock.runFor(1200);
      await p.evaluate(() => {
        D.goStep(2); D.goStep(3);
        const v = structuredClone(D.S.view);
        let id = Math.max(...v.events.map(ev => ev.id), 0);
        v.events.push({type:'clock',delta:99,ts:oldTime,id:++id},
          {type:'blocked',a:'nike',b:'skims',ts:Date.now(),id:++id});
        D.applyView(v);
      });
      await p.clock.runFor(300);
      assert.equal(await p.locator('#toast.on').count(), 0);
      assert.equal(await p.locator('#fx .gavel').count(), 1);
    });
    await test('generation change cancels a queued batch', '?demo=3', async p => {
      await market(p);
      await p.evaluate(() => {
        const v = structuredClone(D.S.view);
        D.applyView({...v, gen:v.gen+1, seq:0, events:[]});
      });
      await p.clock.runFor(950);
      assert.equal(await p.locator('#fx > *, #toast.on').count(), 0);
    });
    await test('phase boundary inside one packet', '?demo=2', async p => {
      await p.evaluate(() => {
        const v = structuredClone(D.S.view);
        let id = Math.max(...v.events.map(ev => ev.id), 0);
        v.events.push({type:'clock',delta:99,id:++id}, {type:'phase',step:3,phase:'deal',id:++id},
          {type:'offer',id:++id,from:'nike',to:'skims',kind:'buy'});
        D.applyView({...v,step:3,phase:'deal'});
      });
      await p.clock.runFor(32);
      assert.equal(await p.locator('.s3 .ft').count() > 0, true);
      assert.equal(await p.locator('.orb').count(), 1);
      assert.equal(await p.locator('#toast.on').count(), 0);
    });
    await test('stable market statistics and timer', '?demo=3', async p => {
      const stable = await p.evaluate(() => {
        const stats = document.querySelector('#stats b');
        const clock = document.querySelector('#timer').firstChild;
        D.applyView(structuredClone(D.S.view));
        return stats.isConnected && clock.isConnected;
      });
      assert.ok(stable);
    });
    await test('late snapshot after phase change', '?demo=3', async p => {
      await p.evaluate(() => {
        const v = structuredClone(D.S.view);
        D.applyView({...v, step:5, phase:'mirror', seq:v.seq+2});
        D.applyView({...v, seq:v.seq+1});
      });
      await p.clock.runFor(500);
      assert.equal(await p.evaluate(() => D.S.step), 5);
    });
    await test('isolated room, polls, pause, awards, exit and late connection', '?autostart=1', async p => {
      await p.waitForFunction(() => window.connections?.length, null, {polling:50});
      await p.evaluate(async () => {
        const data = await import('/shared/data.js');
        const {fakeGame} = await import('/shared/engine.js');
        const v = fakeGame(data, {step:4, seed:3, groups:9});
        let seq = v.seq;
        window.feed = fields => connections.at(-1).onState({...v, seq:++seq, now:Date.now(), ...fields});
        window.poll = {scenario:'beverage',stage:'vote1',counts:[{buy:1},{buy:0}],voteEndsAt:Date.now()+60000};
        feed({step:0,phase:'join',coldOpen:poll});
      });
      await p.clock.runFor(1000);
      assert.equal(await p.locator('#coldTime').textContent(), '0:59');
      const sameQR = await p.evaluate(() => {
        const qr = document.querySelector('#coldQR canvas, #coldQR img');
        feed({step:0,phase:'join',coldOpen:{...poll,counts:[{buy:3},{}]}});
        return qr.isConnected && document.querySelector('#n-buy').textContent === '3';
      });
      assert.ok(sameQR);
      await p.evaluate(() => feed({step:0,phase:'join',coldOpen:{...poll,stage:'hold'}}));
      assert.ok(await p.locator('#startBtn').isVisible());
      await p.locator('#startBtn').evaluate(el => el.click());
      assert.equal(await p.evaluate(() => commands.at(-1).stage), 'join');
      await p.evaluate(() => feed({step:0,phase:'join'}));
      assert.ok(await p.locator('#qr canvas,#qr img').count());
      assert.equal(await p.locator('#startBtn').isVisible(), false);
      await p.evaluate(() => feed({step:3,phase:'deal',timer:{paused:true,left:67000}}));
      await p.clock.runFor(1000);
      assert.ok(await p.locator('#pausebox').isVisible());
      assert.equal(await p.locator('#timer').innerText(), '1:07');
      await p.keyboard.press('p');
      assert.equal(await p.evaluate(() => commands.at(-1).op), 'togglePause');
      await p.evaluate(() => {feed({step:4,phase:'reveal'}); D.goStep(4,{revealIdx:D.S.view.deals.length});});
      assert.equal(await p.locator('#pausebox').isVisible(), false);
      assert.ok(await p.locator('.team-rank tbody tr').count());
      await p.locator('#awardBonus').evaluate(el => el.click());
      await p.locator('#bonusGroup').selectOption({index:1});
      await p.locator('[data-reason="discussion"]').evaluate(el => el.click());
      assert.equal(await p.evaluate(() => commands.at(-1).op), 'awardBonus');
      await p.evaluate(() => {
        const v = structuredClone(D.S.view);
        const row = v.teamRanking.rows.find(r => r.grp === commands.at(-1).grp);
        row.awards = ['discussion']; row.manual = 1; row.total += 1;
        window.table = document.querySelector('#teamRankScroll');
        D.applyView(v);
      });
      assert.match(await p.locator('#bonusStatus').innerText(), /awarded to Group/);
      assert.ok(await p.evaluate(() => table.isConnected));
      await p.evaluate(() => feed({step:5,phase:'mirror'}));
      assert.equal(await p.locator('#bonusDialog').isVisible(), false);
      await p.keyboard.press('Escape');
      assert.ok(await p.locator('#endDialog').isVisible());
      await p.keyboard.press('Escape');
      await p.evaluate(async () => { await connections[0].onGone(); });
      await p.waitForFunction(() => !D.S.started, null, {polling:50});
      await p.evaluate(async () => {
        await D.startGame({fresh:true});
        feed({step:0,phase:'join'});
        connections[0].onState({...D.S.view,seq:999999,step:5,phase:'mirror'});
        connections[0].onStatus('reconnecting');
      });
      assert.deepEqual(await p.evaluate(() => [D.S.room,D.S.step,!!document.querySelector('.s0')]), ['NEXT',0,true]);
      await p.keyboard.press('Escape');
      await p.locator('#endDialog [value="end"]').evaluate(el => el.click());
      await p.waitForFunction(() => sessionStorage.fixtureEnd === 'NEXT' && !localStorage.getItem('df-present-room'), null, {polling:50});
    });
    await test('startup failure leaves readable status and retry', '?autostart=1&fixtureRefusal', async p => {
      await p.waitForFunction(() => document.querySelector('#resumeInfo').textContent.includes('Room unavailable'),
        null, {polling:50,timeout:2500});
      assert.ok(await p.locator('#resumeInfo').isVisible());
      assert.ok(await p.locator('#startBtn').isVisible());
    });
    await test('saved-room choice and practice', '', async p => {
      await p.evaluate(() => localStorage.setItem('df-present-room',
        JSON.stringify({room:'SAVE',key:'fixture',at:Date.now(),real:12,step:4})));
      await p.reload();
      await p.waitForFunction(() => window.__dealFloor, null, {polling:50});
      assert.ok(await p.locator('#startBtn').isVisible());
      assert.ok(await p.locator('#practiceStart').isVisible());
      await p.locator('#newGame').evaluate(el => el.click());
      assert.ok(await p.locator('#ch-resume').isVisible());
      assert.match(await p.locator('#ch-resume').textContent(), /SAVE/);
      await p.keyboard.press('Escape');
      await p.locator('#practiceStart').evaluate(el => el.click());
      await p.waitForFunction(() => window.connections?.length, null, {polling:50});
      assert.equal(await p.locator('#startBtn').isVisible(), false);
    });
    await test('Fizz leaves and restarts on Back', '', async p => {
      await p.keyboard.press('ArrowRight');
      await p.locator('#storyArt video').waitFor({state:'attached'});
      await p.evaluate(() => {
        const v = window.firstPour = document.querySelector('#storyArt video');
        const pause = v.pause.bind(v);
        v.pause = () => {window.explicitStop = true; pause();};
      });
      await p.waitForFunction(() => !firstPour.paused && firstPour.readyState >= 2, null, {polling:50, timeout:5000});
      await p.keyboard.press('ArrowRight');
      assert.equal(await p.locator('#opening').getAttribute('data-slide'), 'market-row');
      assert.ok(await p.evaluate(() => window.explicitStop && firstPour.paused));
      await p.keyboard.press('ArrowLeft');
      assert.ok(await p.evaluate(() => document.querySelector('#storyArt video') !== firstPour));
    });
  }
} finally { await browser.close(); }
if (failures.length) process.exitCode = 1;
