// THE DEAL FLOOR: presenter round 2 checks (rehearsal default, floor tags, offer badges, deal bursts on real tiles,
// reveal price, mirror answer beat, drill heading, keys under the M panel, ← to a seen screen).
//   node tools/present-r2-check.mjs                            unit checks of present/logic.js only (no server)
//   node tools/present-r2-check.mjs --url http://localhost:8962 [--out DIR]   also drives /present (Playwright Chromium)
import * as DATA from '../shared/data.js';
import { scoreDeal } from '../shared/engine.js';
import { startChoice, choiceDefault, savedAfter, isClassRoom, STALE_MS, IDLE_MS, REHEARSAL_IDLE_MS, SMALL_ROOM } from '../present/logic.js';

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const BASE = arg('url', null) ? String(arg('url')).replace(/\/+$/, '') : null;
const OUT = arg('out', null);
const errors = [];
let passes = 0;
const check = (ok, label) => { if (ok) { passes++; console.log('  ok  ', label); } else { errors.push(label); console.log('  FAIL', label); } return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function unit() {
  const now = 1e12;
  const fresh = { room: 'ABCD', key: 'k', at: now - 60000 };
  // finished rehearsal, bots off at the end (or never used), reopened a minute later
  check(choiceDefault({ step: 8, bots: false, deals: 3, players: 0, idleMs: 60000 }, fresh, now) === 'new', 'a finished game (step 8, no bots, 3 deals) highlights New game');
  check(choiceDefault({ step: 8, bots: false, deals: 3, players: 40, idleMs: 1000 }, fresh, now) === 'resume', 'a finished class-sized game highlights Resume (round 5: a relaunch during the wrap)');
  check(choiceDefault(null, { ...fresh, step: 8 }, now) === 'new', 'offline: a saved finished game highlights New game');
  // bots were on earlier in this room (the sticky practice flag), now off. The flag makes it a rehearsal only while it
  // has SMALL_ROOM (4) or fewer real phones: more real phones is a class room whatever the flag or the bots say.
  const prac = savedAfter(fresh, true, 3, now - 5000);
  const after = savedAfter(prac, false, 5, now - 1000);
  check(prac.practice === true && after.practice === true && after.bots === false, 'savedAfter keeps the practice flag once bots were on');
  check(savedAfter(fresh, false, 2, now).practice === false, 'savedAfter: a class room with no bots is not practice');
  check(choiceDefault({ step: 5, bots: false, deals: 3, players: 1, idleMs: 10000 }, after, now) === 'new', 'bots on earlier then D off, 1 real phone: New game is gold');
  check(choiceDefault(null, after, now) === 'new', 'offline: bots on earlier, no class-sized count saved: New game is gold');
  const big = savedAfter(after, false, 5, now - 1000, SMALL_ROOM + 1);
  check(choiceDefault({ step: 5, bots: false, deals: 3, players: SMALL_ROOM + 1, idleMs: 10000 }, big, now) === 'resume', 'bots on earlier but more than 4 real phones: a class room, Resume is gold');
  check(choiceDefault({ step: 5, bots: true, deals: 3, players: 40, idleMs: 10000 }, big, now) === 'resume', 'bots on now in a class-sized room (saved real count): Resume is gold');
  check(isClassRoom(big, now) === true && isClassRoom(after, now) === false, 'isClassRoom: class-sized despite the practice flag; a small practice room is not');
  check(startChoice({ step: 0, bots: false, deals: 0 }, after, now) === 'ask', 'START asks for a room that had practice bots, even on step 0');
  // two-phone rehearsal, no bots, quiet a few minutes
  check(choiceDefault({ step: 5, bots: false, deals: 2, players: 2, idleMs: REHEARSAL_IDLE_MS + 1000 }, fresh, now) === 'new', 'two-phone rehearsal quiet 2+ min highlights New game');
  // a mid-class refresh still resumes
  check(choiceDefault({ step: 5, bots: false, deals: 9, players: 32, idleMs: 6 * 60000 }, fresh, now) === 'resume', 'mid-class refresh on a mirror (32 phones, quiet 6 min) highlights Resume');
  check(choiceDefault({ step: 3, bots: false, deals: 4, players: 30, idleMs: 3000 }, fresh, now) === 'resume', 'mid-class refresh in the deal window highlights Resume');
  check(choiceDefault({ step: 4, bots: false, deals: 2, players: 2, idleMs: 20000 }, fresh, now) === 'resume', 'a quick refresh during a rehearsal still highlights Resume');
  check(choiceDefault({ step: 3, bots: false, deals: 4, idleMs: IDLE_MS + 1 }, fresh, now) === 'new', 'idle 20+ min still highlights New game');
  check(choiceDefault({ step: 3, bots: false, deals: 4, idleMs: 1000 }, { ...fresh, at: now - STALE_MS - 1 }, now) === 'new', 'old save still highlights New game');
  // the reveal's numbers add up with the price shown: a zero-fit stake with no risks is -3, all of it the price
  const sc = scoreDeal(DATA, { a: 'spotify', b: 'uber', kind: 'stake' });
  check(sc.fit === 0 && sc.risks.length === 0 && sc.cost === 3 && sc.value === -3,'Spotify + Uber stake: fit 0, no risks, price 3, value -3 (cost: ' + sc.cost + ', value: ' + sc.value + ')');
}

async function browser() {
  const { chromium } = await import('playwright');
  const b = await chromium.launch({ args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const pageErrors = [];
  const open = async (q) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrors.push(q + ': ' + e.message));
    await p.goto(BASE + '/present/' + q);
    await p.waitForFunction(() => !!window.__dealFloor, null, { timeout: 15000 });
    return p;
  };
  const shot = async (p, name) => { if (OUT) await p.screenshot({ path: OUT.replace(/\/+$/, '') + '/' + name + '.png' }); };
  // every text node's font size inside #stage (stage px), smallest first
  const small = (p, sel) => p.evaluate((sel) => {
    const st = document.querySelector('#stage');
    const k = st.getBoundingClientRect().width / 1280;
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).visibility === 'hidden') continue;
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.textContent.trim()) out.push({ t: n.textContent.trim().slice(0, 30), px: parseFloat(getComputedStyle(el).fontSize) });
      }
    }
    return out.filter((x) => x.px < 28 - 0.01);
  }, sel);

  /* the floor with deals: tags 28 px, no clipping, partner logo, subtype pill */
  let p = await open('?demo=3&groups=12&progress=0.9&t=5');
  await sleep(1500);
  const tags = await p.evaluate(() => [...document.querySelectorAll('.ft')].map((el) => {
    const g = el.querySelector('.gtag'), dk = el.querySelector('.dk'), dw = el.querySelector('.dw');
    return { co: el.dataset.co, gtag: g ? { t: g.textContent, clip: g.scrollWidth > g.clientWidth + 1, px: parseFloat(getComputedStyle(g).fontSize) } : null, dk: dk ? { t: dk.textContent, px: parseFloat(getComputedStyle(dk).fontSize), over: dk.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom - 3 } : null, dwLogo: !!(dw && dw.querySelector('.art.logo')), tagBottom: el.querySelector('.ft-tag').getBoundingClientRect().bottom, tileBottom: el.getBoundingClientRect().bottom };
  }));
  check(tags.every((x) => !x.gtag || (!x.gtag.clip && x.gtag.px >= 28)), 'floor GROUP/Computer tags are 28 px and not clipped (' + tags.filter((x) => x.gtag).map((x) => x.gtag.t).join(', ') + ')');
  const dealt = tags.filter((x) => x.dk);
  check(dealt.length > 0 && dealt.every((x) => x.dk.px >= 28 && x.dwLogo), 'dealt tiles: kind pill 28 px with the partner logo (' + dealt.map((x) => x.dk.t).join(', ') + ')');
  check(dealt.every((x) => x.tagBottom <= x.tileBottom - 2), 'dealt tile tags stay inside the tile');
  check(!dealt.some((x) => x.dk.t === 'TEAM UP'), 'floor pills name the team-up kind, not just TEAM UP');
  const smallFloor = await small(p, '#screen .ft *, #screen .stats *');
  check(smallFloor.length === 0, 'no floor tile or stats text under 28 px (' + JSON.stringify(smallFloor.slice(0, 5)) + ')');
  await shot(p, 'floor-dealt');
  await p.close();

  /* early floor with pending offers: badges sit on their target tile only */
  p = await open('?demo=3&groups=12&progress=0.08&t=5');
  await sleep(1500);
  const bad = await p.evaluate(() => {
    const out = { n: 0, outside: [] };
    const tiles = [...document.querySelectorAll('.ft')].map((el) => ({ co: el.dataset.co, r: el.getBoundingClientRect() }));
    for (const g of document.querySelectorAll('#lines2 .obadge')) {
      out.n++;
      const r = g.getBoundingClientRect();
      const hit = tiles.filter((t) => r.left < t.r.right && r.right > t.r.left && r.top < t.r.bottom && r.bottom > t.r.top);
      if (hit.length !== 1) out.outside.push(hit.map((t) => t.co).join('+') || 'none');
    }
    return out;
  });
  const early = await p.evaluate(() => [...document.querySelectorAll('.ft .gtag')].map((g) => ({ t: g.textContent, clip: g.scrollWidth > g.clientWidth + 1 || g.getBoundingClientRect().right > g.closest('.ft').getBoundingClientRect().right - 3, px: parseFloat(getComputedStyle(g).fontSize) })));
  check(early.length > 0 && early.every((x) => !x.clip && x.px >= 28), 'floor GROUP/Computer tags are 28 px and not clipped (' + early.map((x) => x.t).join(', ') + ')');
  check(bad.outside.length === 0, 'offer badges each sit on exactly one tile (' + bad.n + ' badges, bad: ' + bad.outside.join(', ') + ')');
  await shot(p, 'floor-offers');
  await p.close();

  /* the deal burst and the gavel land on the two tiles, never between them */
  p = await open('?demo=3&anim=1');
  const at = await p.evaluate(async () => {
    const m = await import('/present/screens.js');
    return { pc: m.dealAnchor('pepsico', 'coca-cola'), pp: m.dealAnchor('pepsico', 'poppi'), cc: m.tileXY('coca-cola'), poppi: m.tileXY('poppi') };
  });
  check(at.pc.x === at.cc.x && at.pc.y === at.cc.y && !at.pc.near, 'PepsiCo + Coca-Cola (columns 1 and 3): the gavel lands on Coca-Cola, not Poppi');
  check(at.pp.near && at.pp.x !== at.poppi.x, 'neighbours PepsiCo + Poppi: the burst stays between them');
  await sleep(16300);   // the scripted run blocks PepsiCo + Coca-Cola at 15.4 s
  const tagsAt = await p.evaluate(() => [...document.querySelectorAll('.blocktag')].map((t) => ({ x: parseFloat(t.style.left), y: parseFloat(t.style.top), sm: t.classList.contains('sm') })));
  const red = await p.evaluate(() => [...document.querySelectorAll('.ft.hitred')].map((e) => e.dataset.co).sort().join(','));
  check(tagsAt.length === 2 && tagsAt.every((t) => t.sm), 'two small BLOCKED tags, one per tile (' + JSON.stringify(tagsAt) + ')');
  check(red === 'coca-cola,pepsico', 'both blocked tiles pulse red (' + red + ')');
  await shot(p, 'floor-blocked');
  await p.close();

  /* reveal: a stake shows its price, and "A clean deal." is not printed beside a negative value */
  for (let i = 0; i < 12; i++) {
    p = await open('?demo=4&deal=' + i + '&t=30');
    await sleep(900);
    const r = await p.evaluate(() => {
      const S = window.__dealFloor.S;
      const order = (S.view.deals || []).slice().sort((a, b) => (a.score.value - b.score.value) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
      const d = order[S.revealIdx];
      if (!d) return null;
      return { kind: d.kind, cost: d.score.cost, blocked: d.score.blocked, value: d.score.value, price: (document.querySelector('.price b') || {}).textContent || null, ok: (document.querySelector('.rcard.ok .rd') || {}).textContent || null, real: (document.querySelector('.real b') || {}).textContent || null };
    });
    await p.close();
    if (!r) break;
    const want = !r.blocked && r.cost > 0;
    check(want ? r.price === '−' + r.cost : r.price === null, 'reveal deal ' + i + ' (' + r.kind + ', value ' + r.value + '): price ' + (r.price || 'none'));
    if (r.ok) check(!(r.value < 0 && /clean/.test(r.ok)), 'reveal deal ' + i + ': no "clean deal" beside a negative value (' + r.ok + ')');
    if (r.real) check(!/TEAM UP:/.test(r.real), 'reveal deal ' + i + ': the real-life head is plain words (' + r.real + ')');
  }

  /* ranking: logos never run into the kind pill; ranking pills and outcome labels 28 px */
  p = await open('?demo=4&deal=end&groups=12&t=30');
  await sleep(1500);
  const rk = await p.evaluate(() => [...document.querySelectorAll('.rank li')].map((li) => {
    const pill = li.querySelector('.kpill').getBoundingClientRect();
    const logos = [...li.querySelectorAll('.nm .art.logo')].map((l) => l.getBoundingClientRect().right);
    return { over: Math.max(...logos) > pill.left - 2, px: parseFloat(getComputedStyle(li.querySelector('.kpill')).fontSize), oc: parseFloat(getComputedStyle(li.querySelector('.oc')).fontSize) };
  }));
  check(rk.length > 0 && rk.every((x) => !x.over), 'ranking: no logo runs into the kind pill (' + rk.length + ' rows)');
  check(rk.every((x) => x.px >= 28 && x.oc >= 28), 'ranking: kind pill and outcome label are 28 px');
  check(await p.evaluate(() => /teaching model/.test((document.querySelector('.snote') || {}).textContent || '')), 'ranking shows the SOURCES_NOTE from data.js');
  await shot(p, 'ranking');
  await p.close();

  /* mirror 1: every choice shows from the start (round 3); the answer lights on →, and the hint says so */
  p = await open('?demo=5');
  await sleep(6000);
  const m1 = await p.evaluate(() => ({ on: document.querySelector('.mterms').classList.contains('on'), hint: document.querySelector('#hint .next').textContent }));
  check(!m1.on && /Show answer/.test(m1.hint), 'Crocs mirror: the answer is not lit after the build and → says Show answer (' + m1.hint + ')');
  await p.keyboard.press('ArrowRight');
  await sleep(700);
  const m2 = await p.evaluate(() => ({ on: document.querySelector('.mterms').classList.contains('on'), step: window.__dealFloor.S.step }));
  check(m2.on && m2.step === 5, 'one → shows the answer and stays on the mirror');
  await shot(p, 'mirror-answer');
  await p.close();

  /* hook: a build under 70% says Show all; after 70% → finishes the build, a second → shows the benchmark, a third moves on (round 3) */
  p = await open('?demo=1');
  await sleep(1200);
  check(/Show all/.test(await p.evaluate(() => document.querySelector('#hint .next').textContent)), 'hook mid-build: the hint says → Show all');
  await sleep(4600);   // past 70% of the hook build
  await p.keyboard.press('ArrowRight');
  await sleep(600);
  check((await p.evaluate(() => window.__dealFloor.S.step)) === 1, 'hook at 70%+: one → finishes the build and stays on the hook');
  await p.keyboard.press('ArrowRight');
  await sleep(600);
  check((await p.evaluate(() => window.__dealFloor.S.step)) === 1 && await p.evaluate(() => document.querySelector('.s1 .hands').classList.contains('answered')), 'hook: the second → shows the benchmark answer');
  await p.keyboard.press('ArrowRight');
  await sleep(600);
  check((await p.evaluate(() => window.__dealFloor.S.step)) === 2, 'hook: the third → moves to the rules');
  // ← to the hook: it mounts finished with the answer shown, so one → moves on again
  await sleep(800);
  await p.keyboard.press('ArrowLeft');
  await sleep(900);
  await p.keyboard.press('ArrowRight');
  await sleep(600);
  check((await p.evaluate(() => window.__dealFloor.S.step)) === 2, '← then → right away: a seen screen does not eat the press');
  await p.close();

  /* drill: heading, task line, "1 answer in", ← asks first */
  p = await open('?demo=7&t=5');
  await sleep(1200);
  const dr = await p.evaluate(() => ({ tag: document.querySelector('.dtag').textContent, fact: document.querySelector('#dfact').textContent }));
  check(/EXAM 3 PRACTICE/.test(dr.tag) && dr.fact.length > 0, 'drill names the Exam 3 task (' + dr.tag + ' / ' + dr.fact + ')');
  await p.evaluate(() => { const S = window.__dealFloor.S; S.view.drill = { ...(S.view.drill || {}), count: 1 }; });
  const one = await p.evaluate(async () => { const m = await import('/present/screens.js'); m.screens[7].update(); return document.querySelector('#dcntl').textContent; });
  check(one === 'answer in', 'drill count 1 reads "1 answer in" (' + one + ')');
  const smallDrill = await small(p, '#screen .dtop *, #screen .dr .tt, #screen .fin *');
  check(smallDrill.filter((x) => x.px < 26).length === 0, 'drill text is 28 px (26 only for a long row): ' + JSON.stringify(smallDrill.slice(0, 4)));
  await shot(p, 'drill');
  await p.keyboard.press('ArrowLeft');
  await sleep(400);
  check((await p.evaluate(() => window.__dealFloor.S.step)) === 7 && /again/.test(await p.evaluate(() => document.querySelector('#toast').textContent)), 'drill: one ← only asks (it moves every phone)');
  await p.close();

  /* M panel open: arrows do not move the game */
  p = await open('?demo=0');
  await sleep(800);
  await p.keyboard.press('m');
  await sleep(200);
  await p.keyboard.press('ArrowRight');
  await sleep(500);
  check((await p.evaluate(() => window.__dealFloor.S.step)) === 0 && /Close the panel/.test(await p.evaluate(() => document.querySelector('#toast').textContent)), 'M panel open: → does not move the game and says why');
  await p.keyboard.press('Escape');
  await p.close();

  /* hook: no stray space before the period */
  p = await open('?demo=1&t=9');
  await sleep(800);
  check(await p.evaluate(() => /merger\.$/.test(document.querySelector('.s1 .vid em').textContent)), 'hook: the period sits inside the "a merger." chip');
  await p.close();

  /* wrap shows the sources note */
  p = await open('?demo=8&t=9');
  await sleep(800);
  check(await p.evaluate(() => /teaching model/.test((document.querySelector('.snote8') || {}).textContent || '')), 'wrap shows the SOURCES_NOTE from data.js');
  await shot(p, 'wrap');
  await p.close();

  check(pageErrors.length === 0, 'no page errors (' + pageErrors.slice(0, 3).join(' | ') + ')');
  await b.close();
}

unit();
if (BASE) await browser();
console.log(errors.length ? `PRESENT R2 CHECK FAIL (${errors.length} of ${passes + errors.length})` : `PRESENT R2 CHECK PASS (${passes} checks)`);
process.exit(errors.length ? 1 : 0);
