// THE DEAL FLOOR: presenter round 4 checks.
//   node tools/present-r4-check.mjs                                   unit checks of present/logic.js only (no server)
//   node tools/present-r4-check.mjs --url http://localhost:8962 [--out DIR]   also drives /present (Playwright Chromium):
//     the drill header with a two-digit count, a reflex double → on the reveal, the early "Reveal now", the reveal sum
//     (FIT x share - PRICE - risks = DEAL SCORE) on every deal shape the engine can make, risk words inside their cards,
//     the stamp clear of the REAL LIFE box, the mirror chips, the floor ticker and pills, a stalled art manifest, and
//     the strict "room gone" rule on START.
import * as DATA from '../shared/data.js';
import * as E from '../shared/engine.js';
import {
  pressTooSoon, STEP_GUARD_MS, CARD_GUARD_MS, revealReady, EARLY_REVEAL_MS, revealMath, priceCard, keepCardIdx,
  roomGoneReply, backupUsable, factChunks, STALE_MS,
} from '../present/logic.js';

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const BASE = arg('url', null) ? String(arg('url')).replace(/\/+$/, '') : null;
const OUT = arg('out', null);
const errors = [];
let passes = 0;
const check = (ok, label) => { if (ok) { passes++; console.log('  ok  ', label); } else { errors.push(label); console.log('  FAIL', label); } return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KINDS = ['buy', 'merge', 'contract', 'stake', 'jv'];

// every deal shape the engine can score (both directions, every kind), as the presenter view sends it
function allScores() {
  const out = [];
  for (const a of DATA.COMPANIES) for (const b of DATA.COMPANIES) {
    if (a === b) continue;
    for (const kind of KINDS) {
      const s = E.scoreDeal(DATA, { a: a.id, b: b.id, kind });
      out.push({ a: a.id, b: b.id, kind, score: { fit: s.fit, matches: s.matchesUnique.map((t) => DATA.TAGS[t]), audience: s.audience, share: s.share, cost: s.cost, risks: s.risks, blocked: s.blocked, value: s.value, outcome: s.outcome, real: s.real } });
    }
  }
  return out;
}

async function unit() {
  const now = 1e12;
  // a reflex double →
  check(pressTooSoon(now, now - 300, 0, 3) === true, 'a → 0.3 s after this page changed the step is ignored');
  check(pressTooSoon(now, now - STEP_GUARD_MS - 1, 0, 3) === false, 'a → after the step guard is a real press');
  check(pressTooSoon(now, 0, now - 350, 4) === true, 'a → 0.35 s after a reveal card went up is ignored (it would skip the whole build)');
  check(pressTooSoon(now, 0, now - CARD_GUARD_MS - 1, 4) === false, 'a → after the card guard skips the build as before');
  check(pressTooSoon(now, 0, now - 300, 5) === false, 'the card guard is only for the reveal step');
  check(pressTooSoon(now, 0, 0, 4) === false, 'nothing recent: a real press');

  // early reveal
  const team = (grp, co, deal, size = 3) => ({ grp, co, deal, size, members: Array.from({ length: size }, () => ({})) });
  const v = { phase: 'deal', teams: [team(1, 'nike', 'd1'), team(2, 'skims', 'd1')], ballots: [], offers: [] };
  check(revealReady(v, 240000, false) === false, 'every group dealt with 4:00 left: no "Reveal now" yet (a group may still be scanning)');
  check(revealReady(v, EARLY_REVEAL_MS, false) === true && revealReady(v, 60000, false) === true, 'every group dealt with 3:00 or less left: "Reveal now"');
  check(revealReady(v, 60000, true) === false, 'practice bots on: never an early reveal (the rehearsal runs the full clock)');
  check(revealReady(v, 4000, false) === false, '5 s or less left: the clock ends it anyway');
  check(revealReady({ ...v, teams: [...v.teams, team(3, 'uber', null)] }, 60000, false) === false, 'a group without a deal: no early reveal');

  // the reveal sum over every deal the engine can make
  const all = allScores();
  let sumOk = 0;
  let shareOk = 0;
  let bad = '';
  for (const c of all) {
    const m = revealMath(c.score);
    const shown = m.kept - m.cost - m.pens.reduce((x, y) => x + y, 0);
    if (shown === c.score.value) sumOk++; else if (!bad) bad = c.a + '+' + c.b + ' ' + c.kind + ' ' + JSON.stringify(m);
    if (c.score.blocked ? (m.mult === '0' && m.kept === 0) : (m.mult === String(c.score.share) && Math.abs(c.score.fit * c.score.share - m.kept) <= 0.5 + 1e-9)) shareOk++;
    else if (!bad) bad = 'share ' + c.a + '+' + c.b + ' ' + c.kind + ' ' + JSON.stringify(m);
  }
  check(sumOk === all.length, `the reveal sum: kept - price - risks = deal score on all ${all.length} deal shapes ${bad}`);
  check(shareOk === all.length, `the kept fit is FIT x CONFIG.share (rounded), and a blocked deal keeps 0, on all ${all.length}`);
  const ex = revealMath({ fit: 30, share: 0.4, cost: 0, risks: [], value: 12 });
  check(ex.mult === '0.4' && ex.kept === 12 && ex.cost === 0, 'a clean contract with fit 30: x0.4 = +12 (the reviewer\'s example)');

  // the card for a deal the price sank
  check(priceCard('stake', DATA.TERMS).label === DATA.TERMS.overpay && priceCard('buy', DATA.TERMS).label === 'Overpayment', 'a stake or a BUY the price sank: the video word Overpayment');
  check(/Setup costs/.test(priceCard('jv', DATA.TERMS).text) && priceCard('jv', DATA.TERMS).label === 'Price too high', 'a joint venture the price sank: "Setup costs were more than the fit."');
  check(priceCard('merge', DATA.TERMS).label === DATA.TERMS.integration && /Combining cost/.test(priceCard('merge', DATA.TERMS).text), 'a MERGE the price sank: Integration challenges, "Combining cost more than the fit." (no premium)');

  // the deal list changing under the reveal
  check(JSON.stringify(keepCardIdx([], ['a', 'b'], 0)) === '{"idx":0,"render":true}', 'an empty list drawn after the 4 s wait, then the final list: card 1, not the ranking');
  check(JSON.stringify(keepCardIdx(['a', 'b'], ['a', 'b', 'c'], 2)) === '{"idx":3,"render":true}', 'on the ranking: stays on the ranking');
  check(JSON.stringify(keepCardIdx(['a', 'b', 'c'], ['x', 'b', 'c'], 1)) === '{"idx":1,"render":false}', 'the card on screen stays (found by its id)');
  check(JSON.stringify(keepCardIdx(['a', 'b', 'c'], ['a', 'c'], 1)) === '{"idx":1,"render":true}', 'the card on screen was undone: the next card is drawn');

  // the strict "room gone" rule
  check(roomGoneReply(404, { ok: false, reason: 'No such room.' }) === true, '404 "No such room.": gone');
  check(roomGoneReply(404, { ok: false, reason: 'Not found.' }) === false && roomGoneReply(404, null) === false && roomGoneReply(500, { reason: 'No such room.' }) === false, 'any other 404, a page with no JSON, or a 500: not gone');
  check(backupUsable({ room: 'ABCD', key: 'k', goneAt: now - 60000 }, now) === true, 'a key moved aside a minute ago can come back');
  check(backupUsable({ room: 'ABCD', key: 'k', goneAt: now - STALE_MS - 1 }, now) === false && backupUsable(null, now) === false, 'an old or missing backup is not offered');

  // drill facts at most two lines each
  const facts = DATA.DRILL.facts;
  check(JSON.stringify(factChunks(facts, () => true)) === JSON.stringify(facts), 'facts that fit two lines take their turns whole');
  const split = factChunks(facts, (t) => t.length < 70);
  check(split.length === 3 && split.join(' ') === facts.join(' '), 'a fact too long for two lines takes its turn one sentence at a time, same words: ' + JSON.stringify(split));
}

async function browser() {
  const { chromium } = await import('playwright');
  const b = await chromium.launch({ args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const pageErrors = [];
  const newCtx = (w = 1280, h = 720) => b.newContext({ viewport: { width: w, height: h } });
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
  const step = (p) => p.evaluate(() => window.__dealFloor.S.step);
  const feed = (p, fn) => p.evaluate((fn) => {
    const D = window.__dealFloor;
    const v = JSON.parse(JSON.stringify(D.S.view));
    // eslint-disable-next-line no-new-func
    new Function('v', fn)(v);
    D.applyView(v);
  }, fn);
  const ALL_DEALT = `v.phase='deal'; v.ballots=[]; v.offers=[]; v.teams=v.teams.filter(t=>t.co && v.deals.some(d=>d.a===t.co||d.b===t.co)).map(t=>({...t, size: Math.max(1,t.size||0), deal: v.deals.find(d=>d.a===t.co||d.b===t.co).id}));`;

  // ---- drill header: "38 answers in" and every fact keep the task line on screen and off the board
  for (const [w, h] of [[1280, 720], [1920, 1080]]) {
    const c = await newCtx(w, h);
    const p = await open('?demo=7&t=30', c);
    await sleep(500);
    const seen = [];
    const t0 = Date.now();
    let worst = null;
    while (Date.now() - t0 < 16000) {
      const r = await p.evaluate(() => {
        const st = document.querySelector('#stage').getBoundingClientRect();
        const k = st.width / 1280;
        const y = (el) => { const q = el.getBoundingClientRect(); return [(q.top - st.top) / k, (q.bottom - st.top) / k]; };
        document.querySelector('#dcount').textContent = '38';
        const f = document.querySelector('#dfact');
        return { text: f.textContent, task: y(document.querySelector('#dtask')), fact: y(f), board: y(document.querySelector('.board'))[0], fs: parseFloat(getComputedStyle(f).fontSize), lines: Math.round(f.offsetHeight / parseFloat(getComputedStyle(f).lineHeight)) };
      });
      if (!seen.includes(r.text)) seen.push(r.text);
      const ok = r.task[0] >= 0 && r.fact[1] <= r.board && r.fs >= 28 && r.lines <= 2;
      if (!ok || !worst) worst = { ...r, ok };
      if (!ok) break;
      await sleep(900);
    }
    check(worst.ok && seen.length >= 2, `drill ${w}x${h}, "38 answers in": task line at y ${Math.round(worst.task[0])} (>= 0), fact ends at ${Math.round(worst.fact[1])} above the board (${Math.round(worst.board)}), 28 px, at most 2 lines, ${seen.length} facts seen`);
    if (w === 1280) await shot(p, 'r4-drill-38');
    await c.close();
  }
  {
    const p = await open('?demo=7&t=1');
    const art = await p.evaluate(() => { const i = document.querySelector('.dintro img'); return !!i && /drill-delivery/.test(i.getAttribute('src') || ''); });
    check(art, 'drill: the drill.delivery art opens the step (manifest art, no longer unused)');
    await p.close();
  }

  // ---- reflex double → on the reveal: the first card keeps its build (no ?t=: the timelines must really run)
  {
    const p = await open('?demo=3');
    await sleep(2500);
    await feed(p, ALL_DEALT);
    await sleep(300);
    check(/Reveal now/.test(await hint(p)), 'floor (2:46 left, every group dealt): → Reveal now');
    await p.keyboard.press('ArrowRight');
    await sleep(350);
    await p.keyboard.press('ArrowRight');
    await sleep(500);
    const r = await p.evaluate(() => ({ step: window.__dealFloor.S.step, idx: window.__dealFloor.S.revealIdx, stamp: Number(getComputedStyle(document.querySelector('#stampbox') || document.body).opacity) }));
    check(r.step === 4 && r.idx === 0 && r.stamp < 0.1, 'a double → on "Reveal now": card 1 is up and still building (stamp not shown) ' + JSON.stringify(r));
    await sleep(800);
    await p.keyboard.press('ArrowRight');
    await sleep(400);
    const r2 = await p.evaluate(() => Number(getComputedStyle(document.querySelector('#stampbox')).opacity));
    check(r2 > 0.9, 'a deliberate → a moment later still skips to the result');
    await p.close();
  }
  {
    const p = await open('?demo=3');
    await sleep(2500);
    await p.keyboard.press('ArrowRight');
    await sleep(800);                       // a deliberate second press (a double tap under 0.6 s never confirms)
    await p.keyboard.press('ArrowRight');   // the confirm
    await sleep(350);
    await p.keyboard.press('ArrowRight');   // a third reflex press
    await sleep(500);
    const r = await p.evaluate(() => ({ step: window.__dealFloor.S.step, stamp: Number(getComputedStyle(document.querySelector('#stampbox') || document.body).opacity) }));
    check(r.step === 4 && r.stamp < 0.1, '"Press → again" confirm plus a third reflex →: card 1 still builds ' + JSON.stringify(r));
    await p.close();
  }

  // ---- early reveal: not with 4:00 left
  {
    const p = await open('?demo=3&t=30');
    await sleep(400);
    await feed(p, ALL_DEALT + ' v.timer = { ...v.timer, endsAt: Date.now() + 240000, left: 240000 };');
    await sleep(400);
    const lab = await p.evaluate(() => document.querySelector('#tlabel').textContent);
    check(!/Every group has a deal/.test(lab) && /End window/.test(await hint(p)), 'every group dealt with 4:00 left: no gold label, the hint stays "End window"');
    await p.keyboard.press('ArrowRight');
    await sleep(300);
    check((await step(p)) === 3, 'every group dealt with 4:00 left: one → asks first');
    await p.close();
  }

  // ---- the reveal: the sum on the card, risk words inside their cards, stamp clear of REAL LIFE
  {
    const all = allScores();
    const seen = new Set();
    const cases = all.filter((c) => {
      const s = c.score;
      const key = s.risks.map((r) => r.co + r.term).join('|') + ':' + (s.matches.length + (s.audience ? 1 : 0)) + ':' + !!(s.real && s.real.note) + ':' + (s.risks.length ? '' : c.kind + (s.value < 0)) + ':' + c.kind;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    for (const [w, h] of [[1280, 720], [1920, 1080]]) {
      const c = await newCtx(w, h);
      const p = await open('?demo=4&deal=0&t=30', c);
      await sleep(600);
      const bads = [];
      let minArt = 999;
      for (const cs of cases) {
        const r = await p.evaluate((cs) => {
          const D = window.__dealFloor;
          const v = JSON.parse(JSON.stringify(D.S.view));
          v.deals = [{ id: 'x1', a: cs.a, b: cs.b, kind: cs.kind, label: cs.kind, ga: 1, gb: 2, house: false, at: 1, revealed: false, score: cs.score }];
          D.S.view = v;
          D.S.revealIdx = 0;
          D.render();
          const st = document.querySelector('#stage').getBoundingClientRect();
          const k = st.width / 1280;
          const num = (sel) => { const e = document.querySelector(sel); return e ? Number(e.textContent.replace('−', '-').replace('+', '')) : 0; };
          const out = [];
          const kept = num('#keepnum');
          const price = num('.price b');
          const pens = [...document.querySelectorAll('.pen')].map((e) => Number(e.textContent.replace('−', '-')));
          const score = num('#vnum');
          if (kept + price + pens.reduce((x, y) => x + y, 0) !== score) out.push(`sum ${kept} ${price} ${pens} != ${score}`);
          const fit = num('#fitnum');
          const mult = Number(((document.querySelector('.keep i') || {}).textContent || '').replace('×', ''));
          if (Math.abs(fit * mult - kept) > 0.5 + 1e-9) out.push(`share ${fit} x ${mult} != ${kept}`);
          if (!/DEAL SCORE/.test(document.querySelector('.vlabel').textContent)) out.push('label');
          let art = 999;
          document.querySelectorAll('.rcard').forEach((card) => {
            const cr = card.getBoundingClientRect();
            const t = card.querySelector('.rtxt').getBoundingClientRect();
            if (t.top < cr.top + 3 * k || t.bottom > cr.bottom - 3 * k) out.push('words leave card');
            const img = card.querySelector('.rart img');
            if (img && img.offsetParent && !card.classList.contains('cfo')) art = Math.min(art, img.getBoundingClientRect().height / k);
          });
          const fs = Math.min(...[...document.querySelectorAll('.rd,.rl')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
          if (fs < 28) out.push('font ' + fs);
          const real = document.querySelector('.real:not(.none)');
          const sb = document.querySelector('#stampbox .art.stamp').getBoundingClientRect();
          if (real && sb.bottom > real.getBoundingClientRect().top - 2 * k) out.push('stamp on REAL LIFE');
          const mid = document.querySelector('.rmid').getBoundingClientRect();
          if (document.querySelector('.risks').getBoundingClientRect().bottom > mid.bottom + 2 * k) out.push('risks below their area');
          const fr = document.querySelector('.fit');
          if (fr.scrollWidth > fr.clientWidth + 2) out.push('sum row too wide');
          const ok = document.querySelector('.rcard.ok');
          if (ok && ok.getBoundingClientRect().height / k > 140) out.push('green panel ' + Math.round(ok.getBoundingClientRect().height / k));
          return { out, art };
        }, cs);
        if (r.out.length) bads.push(`${cs.a}+${cs.b} ${cs.kind}: ${r.out.join(', ')}`);
        if (r.art < 999) minArt = Math.min(minArt, r.art);
      }
      check(bads.length === 0, `reveal ${w}x${h}: on ${cases.length} deal shapes the numbers add up (FIT x share - PRICE - risks = DEAL SCORE), words stay in their cards at 28+ px, the stamp clears REAL LIFE` + (bads.length ? ': ' + bads.slice(0, 4).join(' | ') : ''));
      check(minArt >= 70, `reveal ${w}x${h}: the smallest risk art is ${Math.round(minArt)} px tall (was 56)`);
      await c.close();
    }
    const p = await open('?demo=4&deal=3&t=30&seed=7&groups=9');
    await sleep(500);
    await shot(p, 'r4-reveal-two-risks');
    await p.close();
  }

  // ---- mirror 1: the M&A reasons only, label in its own column
  {
    const p = await open('?demo=5&t=30&answer=0');
    const m = await p.evaluate(() => {
      const chips = [...document.querySelectorAll('.mterms .chip')];
      const lead = document.querySelector('.mterms .lead').getBoundingClientRect();
      return { n: chips.length, texts: chips.map((c) => c.textContent), ans: document.querySelectorAll('.mterms .chip.ans').length, leadRight: lead.right, minLeft: Math.min(...chips.map((c) => c.getBoundingClientRect().left)), lead: document.querySelector('.mterms .lead').textContent };
    });
    check(m.n === 6 && !m.texts.includes(DATA.TERMS.learning) && m.ans === 2, 'mirror 1 (Crocs bought HEYDUDE): the six M&A failure reasons, no alliance "Learning race"');
    check(m.minLeft > m.leadRight, 'mirror 1: the label has its own column; no chip row starts under it');
    await p.keyboard.press('ArrowRight');
    await sleep(600);
    check(await p.evaluate(() => document.querySelector('.mterms').classList.contains('on') && /Answer/.test(document.querySelector('.mterms .lead').textContent)), 'mirror 1: → lights the answer');
    await shot(p, 'r4-mirror1');
    await p.close();
  }

  // ---- floor: the ticker clears the hint bar; the kind pill clears the partner logo
  {
    const p = await open('?demo=3&t=30&groups=12');
    await sleep(1500);
    const r = await p.evaluate(() => {
      const tk = document.querySelector('.ticker').getBoundingClientRect();
      const hint = document.querySelector('#hint').getBoundingClientRect();
      const corner = document.querySelector('#corner-l').getBoundingClientRect();
      const gaps = [...document.querySelectorAll('.ft.dealt')].map((t) => {
        const dk = t.querySelector('.dk').getBoundingClientRect();
        const img = t.querySelector('.dw img') || t.querySelector('.dw .art');
        return img.getBoundingClientRect().top - dk.bottom;
      });
      const k = document.querySelector('#stage').getBoundingClientRect().width / 1280;
      return { tk: tk.bottom / k, hint: hint.top / k, corner: corner.top / k, gap: Math.min(...gaps) / k };
    });
    check(r.tk <= Math.min(r.hint, r.corner) - 4, `floor: the ticker ends at ${Math.round(r.tk)}, above the hint bar and the DEMO / PRACTICE chips (${Math.round(Math.min(r.hint, r.corner))})`);
    check(r.gap >= 4, `floor: at least 4 px between every kind pill and the partner logo (min ${r.gap.toFixed(1)})`);
    await p.close();
  }

  await live(newCtx, open);
  await b.close();
  check(pageErrors.length === 0, 'no page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
}

async function live(newCtx, open) {
  const startBtn = (p) => p.evaluate(() => document.querySelector('#startBtn').click());
  // ---- a stalled art manifest: START still works with the mouse
  {
    const c = await newCtx();
    await c.route('**/assets/manifest.json', () => { /* never answers */ });
    const p = await c.newPage();
    await p.goto(BASE + '/present/');
    await p.waitForFunction(() => !!window.__dealFloor, null, { timeout: 4000 }).catch(() => {});
    await sleep(600);
    await startBtn(p).catch(() => {});
    const ok = await p.waitForFunction(() => window.__dealFloor && window.__dealFloor.S.started && window.__dealFloor.S.room, null, { timeout: 12000 }).then(() => true, () => false);
    check(ok, 'art manifest stalled: clicking START still starts a room');
    await c.close();
  }
  // ---- the live connection says "gone" (the socket closes with the room's 4001) but the room still answers: the
  // presenter keeps its room and key and reconnects, instead of dropping to START
  {
    const c = await newCtx();
    let n = 0;
    const p = await c.newPage();
    await p.routeWebSocket(/\/ws/, (ws) => {
      n++;
      if (n === 1) { setTimeout(() => ws.close({ code: 4001, reason: 'test' }), 1500); return; }
      ws.connectToServer();
    });
    await p.goto(BASE + '/present/');
    await p.waitForFunction(() => !!window.__dealFloor, null, { timeout: 15000 });
    await sleep(800);
    await startBtn(p);
    await p.waitForFunction(() => window.__dealFloor.S.room, null, { timeout: 12000 }).catch(() => {});
    const room = await p.evaluate(() => window.__dealFloor.S.room);
    await sleep(6000);
    const r = await p.evaluate(() => ({ room: window.__dealFloor.S.room, started: window.__dealFloor.S.started, status: window.__dealFloor.S.status, view: !!window.__dealFloor.S.view, saved: localStorage.getItem('df-present-room') }));
    check(n >= 2 && r.room === room && r.started && r.status === 'up' && r.view && (r.saved || '').includes(room), `a stray "gone" on the live connection: still in room ${room}, reconnected, key kept ` + JSON.stringify({ ...r, saved: !!r.saved, sockets: n }));
    await c.close();
  }
  // ---- START with a saved room and a proxy 404 on /info: asks, keeps the key
  {
    const c = await newCtx();
    await c.addInitScript(() => { try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('df-present-room', JSON.stringify({ room: 'QQQQ', key: 'k1', at: Date.now() })); } } catch (e) { /* ignore */ } });
    await c.route('**/info', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<html>Blocked by the campus filter</html>' }));
    const p = await open('', c);
    await sleep(1500);
    await startBtn(p);
    await p.waitForFunction(() => !document.querySelector('#st-choice').hidden, null, { timeout: 9000 }).catch(() => {});
    const r = await p.evaluate(() => ({ ask: !document.querySelector('#st-choice').hidden, saved: localStorage.getItem('df-present-room') }));
    check(r.ask && /QQQQ/.test(r.saved || ''), 'START, /info answers a proxy 404 page: Resume or New game is asked, the saved key is kept');
    await c.close();
  }
  // ---- START with the room's own "No such room.": a new game, the old key moved aside (not deleted)
  {
    const c = await newCtx();
    await c.addInitScript(() => { try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('df-present-room', JSON.stringify({ room: 'QQQQ', key: 'k1', at: Date.now() })); } } catch (e) { /* ignore */ } });
    const p = await open('', c);
    await sleep(1500);
    await startBtn(p);
    await p.waitForFunction(() => window.__dealFloor.S.room && window.__dealFloor.S.room !== 'QQQQ', null, { timeout: 12000 }).catch(() => {});
    const r = await p.evaluate(() => ({ room: window.__dealFloor.S.room, saved: localStorage.getItem('df-present-room') }));
    check(r.room && r.room !== 'QQQQ' && /"room":"[A-Z]{4}"/.test(r.saved || ''), 'START, room QQQQ is really gone: a new game (' + r.room + ')');
    await c.close();
  }
}

await unit();
if (BASE) await browser();
console.log(errors.length ? `PRESENT R4 CHECK: ${errors.length} FAIL, ${passes} ok` : `PRESENT R4 CHECK PASS (${passes} checks)`);
process.exit(errors.length ? 1 : 0);
