// THE DEAL FLOOR: presenter round 3 checks.
//   node tools/present-r3-check.mjs                                   unit checks of present/logic.js only (no server)
//   node tools/present-r3-check.mjs --url http://localhost:8962 [--out DIR]   also drives /present (Playwright Chromium):
//     demo pages (hook beat, - confirm, every group dealt, follow signals, wrap refresh, stamp fit, risk cards, mirror
//     chips, drill task line, ranking note, floor pills) and a live room (START stalls, Practice with bots in a class
//     lobby, - ending the window with the buzzer, a second presenter page following the reveal and the mirror answer).
import {
  cutNeedsConfirm, CUT_CONFIRM_MS, buzzOnEnd, allDealt, followSignal, FOLLOW_SETTLE_MS, keepPending, autoBots, deadline,
  wrapNums, startChoice,
} from '../present/logic.js';
import * as DATA from '../shared/data.js';
import { fakeGame } from '../shared/engine.js';

// A demo reveal card that fits a test (the demo games change when the bots do): first seed (demo defaults: 9 groups,
// progress 0.45) and card index, in the projector's reveal order, whose deal passes pred. Hardening round 5.5.
function demoCard(pred) {
  for (let seed = 1; seed <= 40; seed++) {
    const v = fakeGame(DATA, { step: 4, groups: 9, seed, progress: 0.45 });
    const ds = v.deals.slice().sort((a, b) => (a.score.value - b.score.value) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
    const i = ds.findIndex(pred);
    if (i >= 0) return '?demo=4&deal=' + i + '&seed=' + seed + '&t=30';
  }
  return null;
}

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const BASE = arg('url', null) ? String(arg('url')).replace(/\/+$/, '') : null;
const OUT = arg('out', null);
const errors = [];
let passes = 0;
const check = (ok, label) => { if (ok) { passes++; console.log('  ok  ', label); } else { errors.push(label); console.log('  FAIL', label); } return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function unit() {
  // '-' with little time left
  check(cutNeedsConfirm(21000) && cutNeedsConfirm(CUT_CONFIRM_MS) && !cutNeedsConfirm(CUT_CONFIRM_MS + 1) && !cutNeedsConfirm(268000), '- asks first only with 35 s or less left');
  check(cutNeedsConfirm(0), '- on an emptied (paused) clock asks first');
  const now = 1e12;
  const prev = { phase: 'deal', timer: { endsAt: now + 21000, paused: false } };
  const rv = { phase: 'reveal', now };
  check(buzzOnEnd(prev, rv, now, 0, 0) === false, 'window ended with 21 s on the clock and no cut: no buzz (as before)');
  check(buzzOnEnd(prev, rv, now, 0, 0, now - 300) === true, 'a confirmed - that emptied the clock buzzes');
  check(buzzOnEnd(prev, rv, now, now - 500, 0, now - 300) === false, '→ End window still never buzzes');
  check(buzzOnEnd({ phase: 'deal', timer: { paused: true, left: 0 } }, rv, now, 0, 0, now - 200) === true, 'P on an emptied paused clock buzzes');
  check(buzzOnEnd(prev, rv, now, 0, 0, now - 60000) === false, 'an old cut does not buzz a later window');

  // every group has a deal
  const team = (grp, co, deal, size = 3) => ({ grp, co, deal, size, members: Array.from({ length: size }, () => ({})) });
  const v = { phase: 'deal', teams: [team(1, 'nike', 'd1'), team(2, 'skims', 'd1'), team(3, 'poppi', 'd2')], ballots: [], offers: [] };
  check(allDealt(v) === true, 'every group with phones has a deal: allDealt');
  check(allDealt({ ...v, teams: [...v.teams, team(4, 'uber', null)] }) === false, 'a group with a company and no deal: not all dealt');
  check(allDealt({ ...v, teams: [...v.teams, team(4, null, null)] }) === false, 'a group still picking: not all dealt');
  check(allDealt({ ...v, teams: [...v.teams, team(5, 'waymo', null, 0)] }) === true, 'a hand-claimed group with no phones does not hold the window');
  check(allDealt({ ...v, ballots: [{ id: 'b' }] }) === false, 'an open vote: not all dealt');
  check(allDealt({ ...v, offers: [{ id: 'o' }] }) === false, 'an open offer: not all dealt');
  check(allDealt({ ...v, phase: 'reveal' }) === false && allDealt({ ...v, teams: [] }) === false, 'not in the window, or no groups: false');

  // a second presenter page follows the driving one
  const ids = ['a', 'b', 'c', 'd'];
  const ev = (deal, id = 1) => ({ type: 'reveal', deal, id });
  const big = FOLLOW_SETTLE_MS + 1;
  check(JSON.stringify(followSignal([ev('c')], 4, ids, 0, big, big)) === '{"idx":2}', 'reveal of card 3 moves a follower on card 1 to card 3');
  check(followSignal([ev('a')], 4, ids, 2, big, big) === null, 'never pulled back');
  check(followSignal([ev('b')], 4, ids, 1, big, big) === null, "the driving page's own reveal changes nothing");
  check(JSON.stringify(followSignal([ev('b'), ev('all', 2)], 4, ids, 1, big, big)) === '{"idx":4}', "'all' on the reveal step: the ranking");
  check(followSignal([ev('all')], 4, ids, 4, big, big) === null, 'already on the ranking: nothing');
  check(followSignal([ev('all')], 4, ids, 1, big, 200) === null, 'a page that just pressed a key is not pulled');
  check(JSON.stringify(followSignal([ev('all')], 5, ids, 4, big, big)) === '{"beat":true}', "'all' on a mirror: show the answer");
  check(JSON.stringify(followSignal([ev('all')], 1, ids, 0, big, big)) === '{"beat":true}' && JSON.stringify(followSignal([ev('all')], 7, ids, 0, big, big)) === '{"beat":true}', "'all' on the hook and the drill: the second beat");
  check(followSignal([ev('all')], 5, ids, 4, 300, big) === null, 'a beat signal right after a step change is ignored (it may be the ranking one)');
  check(followSignal([ev('all')], 3, ids, 0, big, big) === null && followSignal([{ type: 'deal' }], 4, ids, 0, big, big) === null, 'other steps and other events: nothing');

  // slow step write
  check(keepPending(5, now - 20000, now, 4, 5) === true, 'a step write still on its way keeps the page on its step after 2.5 s');
  check(keepPending(5, now - 20000, now, 4, null) === false, 'once the write is answered, 2.5 s later the server step wins');
  check(keepPending(5, now - 1000, now, 4, null) === true, 'within 2.5 s the page keeps its step');
  check(keepPending(5, now - 1000, now, 5, 5) === false, 'the server reached the step: pending cleared');
  check(keepPending(null, 0, now, 4, null) === false, 'nothing pending');

  // practice bots at START
  const lobby = { bots: { on: false }, teams: [{ members: [{ bot: false }] }] };
  check(autoBots(lobby, true) === 'refuse', 'Practice with bots in a lobby with a real phone: no bots, say so');
  check(autoBots({ bots: { on: false }, teams: [] }, true) === 'send', 'an empty room: bots on');
  check(autoBots({ bots: { on: true }, teams: [] }, true) === 'none' && autoBots(lobby, false) === 'none', 'bots on already, or not asked: nothing');
  const saved = { room: 'ABCD', key: 'k', at: now - 60000 };
  check(startChoice({ step: 0, bots: false, deals: 0 }, saved, now) === 'resume', 'START in a class lobby still resumes quietly');
  check(startChoice({ step: 0, bots: false, deals: 0 }, saved, now, { bots: true }) === 'ask', 'Practice with bots with a saved room asks first');
  check(startChoice(null, null, now, { bots: true }) === 'new', 'Practice with bots and no saved room: a new game');

  // deadline
  let r = await deadline(new Promise(() => {}), 50).then(() => 'ok', (e) => e.reason);
  check(r === 'timeout', 'a request that never answers times out');
  r = await deadline(Promise.resolve(7), 50);
  check(r === 7, 'a quick answer passes through');
  r = await deadline(Promise.reject(new Error('x')), 50).then(() => 'ok', (e) => e.message);
  check(r === 'x', 'a quick failure passes through');

  // wrap numbers
  const w1 = wrapNums({ total: 4, failureRate: 0.25, counts: { success: 1, meh: 2, failed: 1 } }, 0.7);
  const w2 = wrapNums({ total: 3, failureRate: 0, counts: { success: 1, meh: 2, failed: 0 } }, 0.7);
  check(w1.fr === 25 && w1.bench === 70 && w1.counts.failed === 1, 'wrapNums: 25% failed, benchmark 70');
  check(w1.sig !== w2.sig && w2.fr === 0, 'a deal undone changes the wrap signature');
  check(wrapNums({ total: 0 }, 0.7).fr === null, 'no deals: no number');
}

async function browser() {
  const { chromium } = await import('playwright');
  const b = await chromium.launch({ args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const pageErrors = [];
  const newCtx = () => b.newContext({ viewport: { width: 1280, height: 720 } });
  const ctx = await newCtx();
  const open = async (q, c = ctx) => {
    const p = await c.newPage();
    p.on('pageerror', (e) => pageErrors.push(q + ': ' + e.message));
    await p.goto(BASE + '/present/' + q);
    await p.waitForFunction(() => !!window.__dealFloor, null, { timeout: 15000 });
    return p;
  };
  const shot = async (p, name) => { if (OUT) await p.screenshot({ path: OUT.replace(/\/+$/, '') + '/' + name + '.png' }); };
  const hint = (p) => p.evaluate(() => (document.querySelector('#hint .next') || {}).textContent || '');
  const toastText = (p) => p.evaluate(() => document.querySelector('#toast').textContent);
  const step = (p) => p.evaluate(() => window.__dealFloor.S.step);
  // feed a demo page a changed copy of its view, plus new events
  const feed = (p, fn, evs = []) => p.evaluate(({ fn, evs }) => {
    const D = window.__dealFloor;
    const v = JSON.parse(JSON.stringify(D.S.view));
    // eslint-disable-next-line no-new-func
    new Function('v', fn)(v);
    const top = Math.max(0, ...(v.events || []).map((e) => e.id));
    evs.forEach((e, i) => v.events.push({ ts: Date.now(), ...e, id: top + 1 + i }));
    D.applyView(v);
  }, { fn, evs });

  // ---- hook: the first → during the build never skips the question; the answer is a second beat
  {
    const p = await open('?demo=1');
    await sleep(5600);
    check(/Show all/.test(await hint(p)), 'hook at 5.6 s: the hint still says Show all (not "The rules")');
    await p.keyboard.press('ArrowRight');
    await sleep(700);
    const op = await p.evaluate(() => getComputedStyle(document.querySelector('.s1 .hands')).opacity);
    check((await step(p)) === 1 && Number(op) > 0.95, 'hook: → at 5.6 s finishes the build and shows "Hands up" (step stays 1)');
    check(/Answer/.test(await hint(p)), 'hook: the hint now says → Answer');
    await p.keyboard.press('ArrowRight');
    await sleep(700);
    const ans = await p.evaluate(() => { const h = document.querySelector('.s1 .hands'); return h.classList.contains('answered') && /70%/.test(h.textContent); });
    check(ans && (await step(p)) === 1, 'hook: the second → shows "Benchmark: 70% fail." in the same box');
    await shot(p, 'r3-hook-answer');
    check(/The rules/.test(await hint(p)), 'hook: then the hint says → The rules');
    await p.keyboard.press('ArrowRight');
    await sleep(800);
    check((await step(p)) === 2, 'hook: the third → goes to the rules');
    // ← to the hook: it mounts finished, answer shown, so one → moves on again
    await sleep(800);
    await p.keyboard.press('ArrowLeft');
    await sleep(900);
    check((await step(p)) === 1 && await p.evaluate(() => document.querySelector('.s1 .hands').classList.contains('answered')), 'hook reached by ←: shown finished, with the answer');
    await p.keyboard.press('ArrowRight');
    await sleep(700);
    check((await step(p)) === 2, 'hook reached by ←: one → moves to the rules');
    await p.close();
  }

  // ---- '-' with 21 s left asks first
  {
    const p = await open('?demo=3&low=1&t=30');
    await p.keyboard.press('-');
    await sleep(200);
    check(/again to end the window/.test(await toastText(p)), '- with 21 s left: "Press − again to end the window now."');
    await p.close();
    const q = await open('?demo=3&t=30');
    await q.keyboard.press('-');
    await sleep(200);
    check(!/again/.test(await toastText(q)), '- with 2:47 left cuts at once (no question)');
    await q.close();
  }

  // ---- every group has a deal: label, hint, one → reveals
  {
    const p = await open('?demo=3&t=30');
    await feed(p, `v.phase='deal'; v.ballots=[]; v.offers=[]; v.teams=v.teams.filter(t=>t.co && v.deals.some(d=>d.a===t.co||d.b===t.co)).map(t=>({...t, size: Math.max(1,t.size||0), deal: v.deals.find(d=>d.a===t.co||d.b===t.co).id}));`);
    await sleep(400);
    const lab = await p.evaluate(() => document.querySelector('#tlabel').textContent);
    check(/Every group has a deal/.test(lab), 'floor: "Every group has a deal" under the clock');
    check(/Reveal now/.test(await hint(p)), 'floor: the hint says → Reveal now');
    await shot(p, 'r3-floor-alldealt');
    await p.keyboard.press('ArrowRight');
    await sleep(900);
    check((await step(p)) === 4, 'floor: one → goes to the reveal when every group has a deal');
    await p.close();
    const q = await open('?demo=3&t=30');
    await q.keyboard.press('ArrowRight');
    await sleep(300);
    check((await step(q)) === 3 && /again to end it/.test(await toastText(q)), 'floor with groups still dealing: → still asks first');
    await q.close();
  }

  // ---- follow signals on demo pages
  {
    const p = await open('?demo=4&deal=0&t=30');
    const ids = await p.evaluate(() => window.__dealFloor.S.view.deals.slice().sort((a, b) => (a.score.value - b.score.value) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true })).map((d) => d.id));
    await feed(p, '', [{ type: 'reveal', deal: ids[2] }]);
    await sleep(300);
    check((await p.evaluate(() => window.__dealFloor.S.revealIdx)) === 2 && /DEAL 3 OF/.test(await p.evaluate(() => document.querySelector('.rcount').textContent)), 'follower: a reveal event for card 3 moves it to card 3');
    await feed(p, '', [{ type: 'reveal', deal: ids[0] }]);
    await sleep(300);
    check((await p.evaluate(() => window.__dealFloor.S.revealIdx)) === 2, 'follower: an older card never pulls it back');
    await feed(p, '', [{ type: 'reveal', deal: 'all' }]);
    await sleep(500);
    check((await p.evaluate(() => window.__dealFloor.S.revealIdx)) === ids.length && !!(await p.$('.s4r')), "follower: 'all' moves it to the ranking");
    await p.close();
    const m = await open('?demo=5');
    await sleep(1700);
    await feed(m, '', [{ type: 'reveal', deal: 'all' }]);
    await sleep(500);
    check(await m.evaluate(() => document.querySelector('.mterms').classList.contains('on')), "follower: 'all' on the mirror shows the answer chips");
    await m.close();
  }

  // ---- wrap numbers follow the summary
  {
    const p = await open('?demo=8&t=30');
    const before = await p.evaluate(() => document.querySelector('#wnum') && document.querySelector('#wnum').textContent);
    await feed(p, `v.summary = { ...v.summary, total: 4, failed: 3, failureRate: 0.75, counts: { success: 0, meh: 1, failed: 3 } };`);
    await sleep(400);
    const after = await p.evaluate(() => ({ n: document.querySelector('#wnum').textContent, t: document.querySelector('.wtally').textContent, w: document.querySelector('#wfill').style.width }));
    check(after.n === '75%' && /3 failed/.test(after.t) && after.w === '75%', 'wrap: a changed summary updates the number, bar and tally (was ' + before + ', now ' + after.n + ')');
    await p.close();
  }

  // ---- stamp word fits its frame; a failed no-risk deal is not green; one risk card is not a huge empty panel
  {
    // a SUCCESS deal with exactly one risk card
    const p = await open(demoCard((d) => d.score.outcome === 'success' && !d.score.blocked && d.score.risks.length === 1) || '?demo=4&deal=5&seed=5&t=30');
    await sleep(600);
    const st = await p.evaluate(() => { const b = document.querySelector('#stampbox .art.stamp b'); return { text: b.textContent, w: b.offsetWidth, size: parseFloat(b.style.fontSize) }; });
    check(st.text === 'SUCCESS' && st.w <= 190 * 1.5 * 0.8 && st.size >= 30, 'SUCCESS fits inside the stamp frame (' + st.w + ' px at ' + st.size + ' px)');
    const one = await p.evaluate(() => { const c = document.querySelector('.risks.n1 .rcard'); const a = c && c.querySelector('.rart'); return c && a ? { h: c.offsetHeight, ah: a.offsetHeight } : null; });
    check(one && one.h <= 252 && one.ah >= 100, 'one risk: the card is at most 250 px tall and its art at least 100 px (' + JSON.stringify(one) + ')');
    await shot(p, 'r3-stamp-success');
    await p.close();
    // a failed deal with fit 0 and no risk card (it was Spotify + Uber stake; the demo games changed)
    const q = await open(demoCard((d) => d.score.outcome === 'failed' && !d.score.blocked && d.score.fit === 0 && !d.score.risks.length) || '?demo=4&deal=1&seed=9&t=30');
    const c = await q.evaluate(() => ({ cfo: !!document.querySelector('.rcard.cfo'), ok: !!document.querySelector('.rcard.ok'), txt: (document.querySelector('.rcard') || {}).textContent }));
    // round 4: a BUY or a stake says the video's word, "Overpayment" (a joint venture keeps "Price too high").
    // Hardening round 5.3: this stake has fit 0 (no tags matched), so it is "Strategic misalignment", not Overpayment.
    check(c.cfo && !c.ok && /Strategic misalignment/.test(c.txt) && /No fit\. Nothing to gain for the price\./.test(c.txt), 'a FAILED deal with fit 0 and no risks: a red CFO "Strategic misalignment" card, no green card');
    await shot(q, 'r3-price-too-high');
    await q.close();
  }

  // ---- mirror 1: every failure reason shows; the answer beat lights two
  {
    const p = await open('?demo=5&t=30&answer=0');
    const m = await p.evaluate(() => ({ n: document.querySelectorAll('.mterms .chip').length, ans: document.querySelectorAll('.mterms .chip.ans').length, on: document.querySelector('.mterms').classList.contains('on'), lead: document.querySelector('.mterms .lead').textContent, mask: document.querySelector('.mask').getBoundingClientRect().top, bot: Math.max(...[...document.querySelectorAll('.mterms .chip')].map((c) => c.getBoundingClientRect().bottom)) }));
    // round 4: the M&A video's six reasons (Learning race is from the Alliance video), labelled "Reasons:"
    check(m.n === 6 && m.ans === 2 && !m.on && /Reasons:/.test(m.lead), 'mirror 1: the six M&A failure reasons show before the answer');
    check(m.bot <= m.mask, 'mirror 1: the chips sit above the HANDS UP bar');
    await p.keyboard.press('ArrowRight');
    await sleep(600);
    check(await p.evaluate(() => document.querySelector('.mterms').classList.contains('on') && /Answer/.test(document.querySelector('.mterms .lead').textContent)), 'mirror 1: → lights the answer');
    await p.close();
  }

  // ---- drill: the task line stays; → Debrief asks the comparative question
  {
    const p = await open('?demo=7&t=30');
    const t0 = await p.evaluate(() => document.querySelector('#dtask').textContent);
    const f0 = await p.evaluate(() => document.querySelector('#dfact').textContent);
    await sleep(7600);
    const t1 = await p.evaluate(() => document.querySelector('#dtask').textContent);
    const f1 = await p.evaluate(() => document.querySelector('#dfact').textContent);
    check(t0 === 'Weigh all three. Then pick.' && t1 === t0, 'drill: the task line stays on screen while picks come in');
    check(f0 !== f1 && f0 && f1, 'drill: only the facts take turns');
    const fit = await p.evaluate(() => { const top = document.querySelector('.dtop').getBoundingClientRect(); const m = document.querySelector('.dmid').getBoundingClientRect(); const f = document.querySelector('#dfact'); return m.bottom <= top.bottom + 2 && parseFloat(getComputedStyle(f).fontSize) >= 28 && f.offsetHeight <= 56 + 2; });
    check(fit, 'drill: task plus a two-line fact fit the top row');
    check(/Debrief/.test(await hint(p)), 'drill: the hint says → Debrief');
    await p.keyboard.press('ArrowRight');
    await sleep(600);
    check((await step(p)) === 7 && /why your pick over the others/.test(await p.evaluate(() => document.querySelector('#dtask').textContent)), 'drill: → shows "Hands up: why your pick over the others?"');
    const dq = await p.evaluate(() => { const e = document.querySelector('#dtask'); const top = document.querySelector('.dtop').getBoundingClientRect(); const r = e.getBoundingClientRect(); return { cut: e.scrollWidth > e.clientWidth + 1, inTop: r.bottom <= top.bottom + 2 }; });
    check(!dq.cut && dq.inTop, 'drill: the debrief question is not cut off and fits the top row ' + JSON.stringify(dq));
    await shot(p, 'r3-drill-debrief');
    await p.close();
  }

  // ---- ranking: the sources note never runs under a two-line no-deal box
  for (const q of ['?demo=4&deal=end&t=30&groups=2', '?demo=4&deal=end&t=30&groups=5&seed=1', '?demo=4&deal=end&t=30']) {
    const p = await open(q);
    await sleep(400);
    const r = await p.evaluate(() => { const n = document.querySelector('.snote'); const s = document.querySelector('.solo'); return n && s ? { n: n.getBoundingClientRect().bottom, s: s.getBoundingClientRect().top } : null; });
    check(!r || r.n <= r.s, 'ranking ' + q + ': the sources note ends above the no-deal box ' + JSON.stringify(r));
    await p.close();
  }

  // ---- floor: dealt tiles keep the kind pill clear of the logo, at the same height
  {
    const p = await open('?demo=3&t=30');
    await sleep(1500);   // the art box shrinks with a 0.4 s transition once a tile is dealt
    const r = await p.evaluate(() => [...document.querySelectorAll('.ft.dealt')].map((t) => {
      const logo = t.querySelector('.ft-logo').getBoundingClientRect();
      const dk = t.querySelector('.dk').getBoundingClientRect();
      return { gap: dk.top - logo.bottom, top: Math.round(dk.top - t.getBoundingClientRect().top), h: Math.round(dk.height) };
    }));
    check(r.length > 0 && r.every((x) => x.gap >= 8), 'floor: every dealt tile has 8+ px between the logo and the kind pill (min ' + Math.min(...r.map((x) => x.gap)).toFixed(1) + ')');
    check(new Set(r.map((x) => x.top)).size === 1 && new Set(r.map((x) => x.h)).size === 1, 'floor: the kind pill sits at the same place on every dealt tile');
    await p.close();
  }

  if (!process.argv.includes('--no-live')) await live(b, newCtx, open, shot);
  await b.close();
  check(pageErrors.length === 0, 'no page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
}

// ---------------- a live room on the given server ----------------
async function live(b, newCtx, open, shot) {
  const { connect } = await import('../shared/client.js');
  const toastText = (p) => p.evaluate(() => document.querySelector('#toast').textContent);
  // (the START button pulses, so Playwright never sees it "stable": click it from the page)
  const startBtn = async (p) => { await p.evaluate(() => document.querySelector('#startBtn').click()); };

  // START with /info stalled: the question shows within ~6 s
  {
    const c = await newCtx();
    await c.addInitScript(() => { try { localStorage.setItem('df-present-room', JSON.stringify({ room: 'ZZZZ', key: 'k', at: Date.now() })); } catch (e) { /* ignore */ } });
    await c.route('**/info', () => { /* never answers */ });
    const p = await open('', c);
    await sleep(1800);
    const t0 = Date.now();
    await startBtn(p);
    await p.waitForFunction(() => !document.querySelector('#st-choice').hidden, null, { timeout: 9000 }).catch(() => {});
    const shown = await p.evaluate(() => !document.querySelector('#st-choice').hidden && /Could not check/.test(document.querySelector('#ch-sub').textContent));
    check(shown && Date.now() - t0 < 8000, 'START with /info stalled: "Could not check it" question in ' + (Date.now() - t0) + ' ms');
    await c.close();
  }
  // START with POST /api/room stalled: back to START with a toast
  {
    const c = await newCtx();
    await c.route('**/api/room', (route) => { if (route.request().method() === 'POST') return; return route.continue(); });
    const p = await open('', c);
    await sleep(1800);
    const t0 = Date.now();
    await startBtn(p);
    await p.waitForFunction(() => !document.querySelector('#start').hidden && !window.__dealFloor.S.started, null, { timeout: 14000 }).catch(() => {});
    const back = await p.evaluate(() => !document.querySelector('#start').hidden && !window.__dealFloor.S.started);
    check(back && /Could not start a room/.test(await toastText(p)), 'START with POST /api/room stalled: START comes back with "Could not start a room" (' + (Date.now() - t0) + ' ms)');
    await c.close();
  }

  // a class lobby with one real phone; the presenter refreshes and clicks "Practice with bots"
  const c = await newCtx();
  const p = await open('', c);
  await sleep(1500);
  await startBtn(p);
  await p.waitForFunction(() => window.__dealFloor.S.room && window.__dealFloor.S.view, null, { timeout: 15000 });
  const room = await p.evaluate(() => window.__dealFloor.S.room);
  const key = await p.evaluate(() => window.__dealFloor.S.key);
  let pv = null;
  const phone = connect({ room, dev: 'r3phone1', base: BASE, onState: () => {} });
  const pres = connect({ room, key, dev: 'r3pres-api', base: BASE, onState: (v) => { pv = v; } });
  const waitFor = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(100); } return false; };
  await waitFor(() => pv);
  await sleep(500);
  const j = await phone.send({ t: 'join', grp: 1 });
  check(j && j.ok !== false, 'a real phone joins group 1');
  await p.reload();
  await p.waitForFunction(() => !!window.__dealFloor, null, { timeout: 15000 });
  await sleep(1500);
  await p.evaluate(() => document.querySelector('#practiceStart').click());
  await p.waitForFunction(() => !document.querySelector('#st-choice').hidden, null, { timeout: 9000 }).catch(() => {});
  check(await p.evaluate(() => !document.querySelector('#st-choice').hidden), 'Practice with bots with a saved class lobby asks Resume or New game');
  await p.evaluate(() => document.querySelector('#ch-resume').click());
  await sleep(3000);
  check(await waitFor(() => pv && pv.bots && pv.bots.on === false, 2000) && /Real players/.test(await toastText(p)), 'Resume from Practice: no bots added to the real phone\'s room, and the page says so');

  // the deal window: three hand-made deals, then - ends it with the buzzer
  await p.evaluate(() => window.__dealFloor.goStep(3));
  await waitFor(() => pv && pv.phase === 'deal');
  for (const [a, bb, kind] of [['nike', 'skims', 'buy'], ['poppi', 'olipop', 'contract'], ['waymo', 'uber', 'contract']]) { const r = await pres.admin({ op: 'deal', from: a, to: bb, kind }); if (r && r.ok === false) console.log('    deal refused', a, bb, r.reason); }
  await waitFor(() => pv && pv.deals.length === 3);
  // cut the clock down to under 30 s without ending it (the API presenter cuts 4:30)
  await pres.admin({ op: 'addTime', seconds: -275 });
  await waitFor(() => pv && pv.timer && pv.timer.endsAt - Date.now() < 30000);
  await sleep(600);
  await p.keyboard.press('-');
  await sleep(1200);
  check(pv.phase === 'deal' && /again to end the window/.test(await toastText(p)), 'live: one - with under 30 s left does not end the window');
  await p.keyboard.press('-');
  check(await waitFor(() => pv && pv.phase === 'reveal', 5000), 'live: a second - ends the window');
  await sleep(1500);
  const st = await p.evaluate(() => window.__dealFloor.stats());
  check(st.lastBuzzAt && Date.now() - st.lastBuzzAt < 6000, 'live: the buzzer plays when - ends the window');

  // a second presenter page (same browser profile, Resume) follows the reveal cards, the ranking and the mirror answer
  const p2 = await open('', c);
  await sleep(1500);
  await startBtn(p2);
  await p2.waitForFunction(() => !document.querySelector('#st-choice').hidden || window.__dealFloor.S.started, null, { timeout: 9000 }).catch(() => {});
  if (await p2.evaluate(() => !document.querySelector('#st-choice').hidden)) await p2.evaluate(() => document.querySelector('#ch-resume').click());
  await p2.waitForFunction(() => window.__dealFloor.S.step === 4, null, { timeout: 15000 }).catch(() => {});
  check((await p2.evaluate(() => window.__dealFloor.S.step)) === 4, 'second page resumes on the reveal');
  const idx = (pg) => pg.evaluate(() => window.__dealFloor.S.revealIdx);
  // the driver: card 1 stamp, then cards 2 and 3 (→ skips to the result, the stamp tells the server)
  await p.bringToFront();
  for (let k = 0; k < 3; k++) {
    await sleep(1200);
    await p.keyboard.press('ArrowRight');   // skip to result (stamp plays, reveal sent)
    await sleep(1500);
    await p.keyboard.press('ArrowRight');   // next card (or the ranking)
  }
  await sleep(2500);
  const d1 = await idx(p);
  const d2 = await idx(p2);
  check(d1 === 3 && d2 === 3 && !!(await p2.$('.s4r')), 'second page follows the driver to the ranking (driver ' + d1 + ', follower ' + d2 + ')');
  await shot(p2, 'r3-follow-ranking');
  // to mirror 1 (a → while the ranking still builds only finishes it)
  for (let k = 0; k < 4 && (await p.evaluate(() => window.__dealFloor.S.step)) !== 5; k++) { await p.keyboard.press('ArrowRight'); await sleep(1000); }
  await p2.waitForFunction(() => window.__dealFloor.S.step === 5, null, { timeout: 8000 }).catch(() => {});
  await sleep(6000);
  // the driver shows the answer (a first → may only finish the build)
  for (let k = 0; k < 3 && !(await p.evaluate(() => document.querySelector('.mterms').classList.contains('on'))); k++) { await p.keyboard.press('ArrowRight'); await sleep(900); }
  check(await p.evaluate(() => window.__dealFloor.S.step === 5 && document.querySelector('.mterms').classList.contains('on')), 'driver shows the mirror answer');
  await sleep(2000);
  check(await p2.evaluate(() => window.__dealFloor.S.step === 5 && document.querySelector('.mterms').classList.contains('on')), 'second page shows the mirror answer chips with the driver');
  await shot(p2, 'r3-follow-mirror');
  phone.close();
  pres.close();
  await c.close();
}

await unit();
if (BASE) await browser();
console.log(errors.length ? `PRESENT R3 CHECK: ${errors.length} FAIL, ${passes} ok` : `PRESENT R3 CHECK PASS (${passes} checks)`);
process.exit(errors.length ? 1 : 0);
