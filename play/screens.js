// THE DEAL FLOOR phone: every screen. Pure DOM builders: (ctx) => { main, dock? }.
// ctx = { view, ui, act, fresh, prevTicks, room }. Facts come from the view or shared/data.js only.
import { COMPANIES, KINDS, DRILL, TIERS, TERMS, SOURCES_NOTE } from '../shared/data.js';
import { h, countUp, confetti, plural } from './ui.js';
import { art, logo, logoByName, product, avatar, roleBadge, kindArt, BY_CO, STAMP_ART, RISK_EMOJI, KIND_EMOJI, confettiSprite } from './art.js';
import { ROLE_INFO, intelPanel, riskCard, nudges, tierLabel } from './intel.js';
import { ballotLine, proposalText, pendingLine, groupCountLine, voteBusy, dealWho, noFreeCompany, canChangeGroup, wrapStats, drillRecap, realHead, mergeRefusal, tieLine, priceWhy, riskCost, eyesNote, keptPoints, knownNote, offerDock } from './logic.js';
import { KNOWN_DILIGENCE_LABEL, scoreDeal, canBuy, canMerge } from '../shared/engine.js';
import * as DATA from '../shared/data.js';
import { dodgedText, dodgeAlts } from '../present/logic.js';

// Same letters the Worker uses for room codes (worker/util.js CODE_ALPHABET: no I, L, O, S).
export const ROOM_LETTERS = 'ABCDEFGHJKMNPQRTUVWXYZ';
const nameOf = (id) => (BY_CO[id] ? BY_CO[id].name : String(id || ''));
const teamKindLabel = (k) => (KINDS[k] ? KINDS[k].label.replace('TEAM UP: ', '') : k);

// ---------- shared pieces ----------
function spinner(text) {
  return h('div', { class: 'spin-wrap' }, h('div', { class: 'spinner' }), text ? h('p', {}, text) : null);
}

// One tap back to the group grid (same link as the pick screen). Only while the engine would allow the move.
function changeGroupLink(ctx) {
  if (!canChangeGroup(ctx.view)) return null;
  return h('button', { class: 'link', type: 'button', onclick: () => ctx.act.startChangeGroup() }, 'Wrong group? Change it');
}

function backBtn(onclick, text) {
  return h('button', { class: 'back', type: 'button', onclick }, '← ', text || 'Back');
}

export function timerPill(view) {
  const t = view.timer;
  if (!t || (t.endsAt == null && t.left == null)) return null;
  return h('span', { class: 'timer', 'data-end': t.paused ? '' : String(t.endsAt), 'data-left': t.paused ? String(t.left == null ? '' : t.left) : '', 'data-paused': t.paused ? '1' : '' }, '');
}

// Up to 2 roles by name; more than that (3 to 5 on a small team) as a count, since every role has its own tab below.
function roleList(roles) {
  const list = roles || [];
  if (list.length > 2) return list.length + ' roles';
  return list.map((r) => (ROLE_INFO[r] || {}).tab || r).join(' + ');
}

function teamHeader(view, opts) {
  const o = opts || {};
  const me = view.me;
  const team = view.team;
  if (!team || !team.co) return null;
  return h('header', { class: 'team-head' + (o.big ? ' big' : '') },
    logo(team.co, 'chip'),
    h('div', { class: 'th-text' },
      h('b', {}, team.name),   // no "Team ": on a narrow phone it wraps the name to 2 lines, and the logo chip says it
      h('small', { class: 'th-roles' }, 'Group ' + team.grp + (me ? ' · ' + roleList(me.roles) : ''))),
    o.timer ? timerPill(view) : null);
}

function membersRow(view) {
  const team = view.team;
  if (!team) return null;
  return h('div', { class: 'members', 'aria-label': 'Your team' }, team.members.map((m, i) => h('div', {
    class: 'member' + (m.you ? ' you' : '') + (m.connected ? '' : ' away'), style: '--i:' + i,
  }, avatar(m.av), roleBadge(m.role, 'mini'), h('small', {}, m.you ? 'You' : (ROLE_INFO[m.role] || { tab: '' }).tab))));
}

function shareNote(view) {
  const size = view.team ? view.team.size : 1;
  if (size > 1) return h('div', { class: 'share' }, h('span', { class: 'big-emoji' }, '\u{1F4AC}'),
    h('div', { class: 'share-t' }, h('b', {}, 'Share what you see with your team!'), h('small', {}, 'Video step: communicate effectively.')));
  return h('div', { class: 'share solo' }, h('span', { class: 'big-emoji' }, '\u{1F31F}'), h('b', {}, 'You are the whole team. You see it all.'));
}

function intelTabs(ctx) {
  const view = ctx.view;
  const roles = (view.me && view.me.roles) || [];
  if (!roles.length || !view.intel) return null;
  let tab = ctx.ui.tab;
  if (!roles.includes(tab)) tab = roles[0];
  const body = intelPanel(tab, view.intel[tab], ctx);
  const info = ROLE_INFO[tab] || {};
  const head = h('div', { class: 'role-line' }, roleBadge(tab, 'sm'),
    h('div', {}, h('b', {}, h('span', { class: 'rl-you' }, 'You are the '), info.label),
      info.video ? h('small', { class: 'rl-video' }, 'Video step: ' + info.video.toLowerCase()) : null));
  if (roles.length < 2) return h('section', { class: 'intel' }, head, body);
  const bar = h('div', { class: 'tabs', role: 'tablist' }, roles.map((r) => h('button', {
    class: 'tab' + (r === tab ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': r === tab ? 'true' : 'false',
    onclick: () => ctx.act.setTab(r),
  }, roleBadge(r, 'tiny'), h('span', {}, (ROLE_INFO[r] || {}).tab || r))));
  return h('section', { class: 'intel' }, bar, head, body);
}

// ---------- entry (no room code) ----------
export function entryScreen(ctx) {
  const code = ctx.ui.code || '';
  const boxes = h('div', { class: 'code-boxes', 'aria-live': 'polite' }, [0, 1, 2, 3].map((i) => h('div', {
    class: 'code-box' + (code[i] ? ' on' : '') + (i === code.length ? ' next' : ''),
  }, code[i] || '')));
  const keys = h('div', { class: 'keypad' }, ROOM_LETTERS.split('').map((l) => h('button', {
    class: 'key', type: 'button', onclick: () => ctx.act.key(l), 'aria-label': l,
  }, l)));
  keys.append(h('button', { class: 'key del', type: 'button', onclick: () => ctx.act.keyBack(), 'aria-label': 'Delete' }, '⌫'));
  const rejoin = ctx.ui.lastRoom && ctx.ui.lastRoom !== code
    ? h('button', { class: 'btn ghost rejoin', type: 'button', onclick: () => ctx.act.useRoom(ctx.ui.lastRoom) }, 'Back to room ' + ctx.ui.lastRoom)
    : null;
  return {
    main: h('div', { class: 'screen entry' },
      h('div', { class: 'title-mark' }, art('title.mark', '\u{1F528}', 'tm')),
      h('h1', { class: 'logo-title' }, 'The Deal Floor'),
      h('p', { class: 'lead-p' }, 'Type the 4 letters on the big screen.'),
      boxes,
      ctx.ui.codeError ? h('p', { class: 'err' }, ctx.ui.codeError) : null,
      keys, rejoin),
  };
}

// ---------- connecting / not found ----------
export function connectingScreen(ctx) {
  if (ctx.ui.noRoom) {
    return {
      main: h('div', { class: 'screen center' },
        h('div', { class: 'big-emoji xl' }, '\u{1F50E}'),
        h('h1', {}, 'Can’t find that room'),
        h('p', { class: 'lead-p' }, 'Check the 4 letters on the big screen.'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => ctx.act.changeRoom() }, 'Type the 4 letters'),
        ctx.room ? h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.act.retry() }, 'Check ' + ctx.room + ' again') : null),
    };
  }
  // slow or blocked network: keep the spinner (the room may well exist), say so calmly, offer a way out
  const slow = ctx.ui.slow;
  return {
    main: h('div', { class: 'screen center' }, spinner('Joining the game...'), h('p', { class: 'room-tag' }, 'Room ' + (ctx.room || '')),
      slow ? h('p', { class: 'lead-p slow-line' }, 'Slow connection. Still joining...') : null,
      slow ? h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.act.reload() }, 'Try again') : null,
      h('button', { class: 'link room-exit', type: 'button', onclick: () => ctx.act.changeRoom() }, 'Exit')),
  };
}

// ---------- group ----------
export function groupScreen(ctx) {
  const view = ctx.view;
  const sizes = (view.groups && view.groups.sizes) || {};
  const max = (view.groups && view.groups.max) || 12;
  const busy = ctx.ui.joining;
  const grid = h('div', { class: 'group-grid' });
  for (let g = 1; g <= max; g++) {
    const n = sizes[g] || 0;
    grid.append(h('button', {
      class: 'gbtn' + (busy === g ? ' busy' : '') + (view.me && view.me.grp === g ? ' mine' : ''), type: 'button', disabled: busy ? true : null,
      style: '--i:' + g, onclick: () => ctx.act.join(g),
    }, h('b', {}, g), h('small', {}, n ? n + ' here' : ' ')));
  }
  return {
    main: h('div', { class: 'screen group' },
      view.me ? backBtn(() => ctx.act.cancelChangeGroup(), 'Stay in group ' + view.me.grp) : null,
      h('h1', {}, 'Your group number?'),
      h('p', { class: 'lead-p' }, 'Tap the number of your discussion group.'),
      grid),
  };
}

// ---------- pick company ----------
function companyTile(ctx, p, i) {
  const taken = p.taken;
  return h('button', {
    class: 'ctile' + (taken ? ' taken' : ''), type: 'button', style: '--i:' + i, disabled: taken ? true : null,
    onclick: () => ctx.act.askPick(p.co),
  }, product(p.co, 'tile-prod'), logo(p.co, 'tile-logo'), taken ? h('span', { class: 'tag-taken' }, p.grp ? 'Group ' + p.grp : 'Taken') : null);
}

export function pickScreen(ctx) {
  const view = ctx.view;
  const wait = view.screen === 'waitpick';
  const list = (view.pick && view.pick.companies) || [];
  if (noFreeCompany(view)) {
    // every company is claimed or already in a deal: the only way forward is a group that has one
    return {
      main: h('div', { class: 'screen center pick none-free' },
        h('div', { class: 'big-emoji xl' }, '\u{1F91D}'),
        h('h1', {}, 'Every company has a deal'),
        h('p', { class: 'lead-p' }, 'Join a group that has a company.'),
        h('button', { class: 'btn primary xl', type: 'button', onclick: () => ctx.act.startChangeGroup() }, 'Change group')),
    };
  }
  const grid = h('div', { class: 'ctile-grid' }, list.map((p, i) => companyTile(ctx, p, i)));
  // the group this phone joined, with the way back right beside it (a mis-tap is caught before the pick sticks)
  const grp = (view.me && view.me.grp) || (view.team && view.team.grp);
  const change = h('button', { class: 'link', type: 'button', onclick: () => ctx.act.startChangeGroup() }, 'Wrong group? Change it');
  return {
    main: h('div', { class: 'screen pick' },
      grp ? h('div', { class: 'grp-line' }, h('b', { class: 'grp-chip' }, 'Group ' + grp), change) : null,
      h('h1', {}, wait ? 'Pick your group’s company' : 'Pick your company'),
      h('p', { class: 'lead-p' }, view.team ? groupCountLine(view.team.size) : ''),
      wait ? h('p', { class: 'note' }, 'Anyone in your group can pick. First pick wins.') : null,
      grid,
      grp ? null : change),
  };
}

// ---------- team (before the deal window) ----------
export function teamScreen(ctx) {
  const view = ctx.view;
  const team = view.team;
  const c = BY_CO[team.co] || {};
  return {
    // compact header (product, title, logo and group in one row), then the avatars, then the intel: on a short phone
    // the intel starts above the dock, like the deal floor. The share card goes under the intel.
    main: h('div', { class: 'screen team' },
      h('div', { class: 'hero' },
        product(team.co, 'hero-prod'),
        h('div', { class: 'hero-t' },
          h('h1', { class: 'pop-in' }, 'You’re on Team ' + team.name + '!'),
          h('div', { class: 'hero-sub' }, logo(team.co, 'chip'), h('span', {}, 'Group ' + team.grp + ' · ' + tierLabel(c.tier))))),
      membersRow(view),
      intelTabs(ctx),
      shareNote(view),
      changeGroupLink(ctx)),
    // SPEC 0 "always say what happens next": in the fixed dock, where "Make an offer" appears when deals open
    dock: h('div', { class: 'dock' }, h('div', { class: 'dock-wait', role: 'status' }, h('b', {}, 'Deals open soon.'), h('span', {}, 'Study your intel.'))),
  };
}

// ---------- floor (deal window) ----------
function ticks(ctx, b) {
  const total = Math.max(b.total, b.yes + b.no, 1);
  const prev = (ctx.prevTicks && ctx.prevTicks[b.id]) || { yes: 0, no: 0 };
  const row = h('div', { class: 'ticks', 'aria-label': b.yes + ' yes, ' + b.no + ' no, ' + total + ' on your team' });
  for (let i = 0; i < total; i++) {
    const kind = i < b.yes ? 'yes' : (i < b.yes + b.no ? 'no' : 'wait');
    const pop = (kind === 'yes' && i >= prev.yes) || (kind === 'no' && i >= prev.no && b.no > prev.no);
    row.append(h('span', { class: 'tick ' + kind + (pop ? ' pop' : '') }, kind === 'yes' ? '✓' : (kind === 'no' ? '✕' : '')));
  }
  return row;
}
function countdownBar(b) {
  return h('div', { class: 'vbar', 'data-exp': String(b.expiresAt || ''), 'aria-hidden': 'true' }, h('i', {}));
}

function proposalCard(ctx, b) {
  const text = proposalText(b);
  const mine = b.myVote === true ? 'You said YES' : (b.myVote === false ? 'You said NO' : null);
  const other = b.type === 'incoming' ? b.from : b.to;
  return h('div', { class: 'card vote-card' + (b.type === 'incoming' ? ' incoming' : '') },
    h('div', { class: 'vc-top' }, kindArt(b.kind, 'sm'), h('div', { class: 'vc-text' }, h('b', {}, text), h('small', {}, mine ? mine + '. Waiting for your team.' : 'Your team is voting.')), other ? logo(other, 'chip') : null),
    ticks(ctx, b), countdownBar(b));
}

function pendingCard(p) {
  return h('div', { class: 'card pend' },
    h('div', { class: 'spinner sm' }),
    h('div', { class: 'pend-t' }, h('b', {}, 'Waiting for ' + p.toName), h('small', {}, pendingLine(p))),
    p.to ? logo(p.to, 'chip') : null);
}

function floorStatus(ctx) {
  const f = ctx.view.floor;
  if (!f) return [];
  const out = [];
  if (f.proposal) out.push(proposalCard(ctx, f.proposal));
  (f.incoming || []).filter((b) => b.myVote !== null).forEach((b) => out.push(proposalCard(ctx, b)));
  if (f.pendingOut) out.push(pendingCard(f.pendingOut));
  return out;
}

export function floorScreen(ctx) {
  const view = ctx.view;
  const f = view.floor || {};
  if (ctx.ui.propose && ctx.ui.propose.step) return proposeFlow(ctx);
  // while the team's offer is out, no new offer: it would take back the one the other team may be accepting
  const d = offerDock(f);
  const dock = h('div', { class: 'dock' },
    h('button', {
      class: 'btn primary xl', type: 'button', disabled: d.off ? true : null, onclick: d.off ? null : () => ctx.act.startPropose(),
    }, d.label),
    d.note ? h('small', { class: 'dock-note' }, d.note) : null);
  return {
    main: h('div', { class: 'screen floor' },
      teamHeader(view, { timer: true }),
      floorStatus(ctx),
      shareNote(view),
      intelTabs(ctx),
      changeGroupLink(ctx)),
    dock,
  };
}

// ---------- propose flow ----------
function hintChips(list) {
  return h('div', { class: 'hints' }, list.map((n) => h('span', { class: 'hint ' + n.cls }, n.text)));
}

function proposeFlow(ctx) {
  const view = ctx.view;
  const p = ctx.ui.propose;
  const targets = (view.floor && view.floor.targets) || [];
  const exit = () => ctx.act.cancelPropose();
  if (p.step === 'company') {
    const list = targets.filter((t) => t.status !== 'mine');
    return {
      main: h('div', { class: 'screen propose' },
        backBtn(exit, 'Back to your intel'),
        h('h1', {}, 'Who do you want a deal with?'),
        h('div', { class: 'tlist' }, list.map((t, i) => {
          const ok = t.kinds && t.kinds.length > 0;
          const status = t.status === 'deal' ? 'Has a deal' : (t.status === 'team' ? 'Group ' + t.grp + ' decides'
            : (t.held ? 'Saved for a group with no company' : 'Open: the Computer says yes'));
          const hints = ok ? nudges(view, t.co, null).filter((n) => !/^CFO/.test(n.text)) : [];
          return h('button', {
            class: 'trow' + (ok ? '' : ' off') + ' s-' + t.status, type: 'button', disabled: ok ? null : true, style: '--i:' + i,
            onclick: () => ctx.act.proposeTo(t.co),
          }, logo(t.co, 'row'), h('div', { class: 'tr-t' }, h('b', {}, t.name), h('small', {}, status), hints.length ? hintChips(hints) : null), ok ? h('span', { class: 'chev' }, '›') : null);
        }))),
    };
  }
  const t = targets.find((x) => x.co === p.to) || { co: p.to, name: nameOf(p.to), kinds: [] };
  const target = h('div', { class: 'target-card' }, logo(t.co, 'chip'), h('div', {}, h('small', {}, 'Offer to'), h('b', {}, t.name)));
  if (p.step === 'kind') {
    const allowed = (k) => (t.kinds || []).includes(k);
    const teamOk = ['contract', 'stake', 'jv'].some(allowed);
    const myCo = BY_CO[view.team && view.team.co] || {};
    const merge2 = mergeRefusal(tierLabel(myCo.tier), tierLabel((BY_CO[t.co] || {}).tier), allowed('buy'), teamOk);
    const opt = (kind, art_, title, line, ok, reason, nud) => h('button', {
      class: 'kbtn k-' + kind + (ok ? '' : ' off'), type: 'button', disabled: ok ? null : true, onclick: () => ctx.act.pickKind(kind),
    }, kindArt(art_, 'lg'), h('div', { class: 'kb-t' }, h('b', {}, title), h('small', {}, ok ? line : reason), nud && ok ? hintChips(nud) : null));
    return {
      main: h('div', { class: 'screen propose' },
        backBtn(() => ctx.act.proposeBack(), 'Pick another'),
        target,
        h('h1', {}, 'What kind of deal?'),
        h('div', { class: 'klist' },
          opt('buy', 'buy', KINDS.buy.label, KINDS.buy.line, allowed('buy'), 'Too small to buy them.', nudges(view, t.co, 'buy')),
          opt('merge', 'merge', KINDS.merge.label, KINDS.merge.line, allowed('merge'), merge2.map((l) => h('span', { class: 'why-line' }, l)), nudges(view, t.co, 'merge')),
          opt('team', 'team', 'TEAM UP', 'Work together. 3 ways.', teamOk, 'Not allowed right now.', null))),
    };
  }
  // ally
  return {
    main: h('div', { class: 'screen propose' },
      backBtn(() => ctx.act.proposeBack(), 'Back'),
      target,
      h('h1', {}, 'How do you team up?'),
      h('div', { class: 'klist' }, ['contract', 'stake', 'jv'].map((k) => {
        const ok = (t.kinds || []).includes(k);
        return h('button', {
          class: 'kbtn k-' + k + (ok ? '' : ' off'), type: 'button', disabled: ok ? null : true, onclick: () => ctx.act.send(k),
        }, kindArt(k, 'lg'), h('div', { class: 'kb-t' }, h('b', {}, teamKindLabel(k)), h('small', {}, KINDS[k].line), ok ? hintChips(nudges(view, t.co, k)) : null));
      }))),
  };
}

// ---------- deal done ----------
export function dealScreen(ctx) {
  const view = ctx.view;
  const d = view.deal || {};
  const team = view.team || {};
  const who = dealWho(d, view.log, team.co);
  const main = h('div', { class: 'screen deal-done' + (ctx.fresh ? ' fresh' : '') },
    h('div', { class: 'burst', 'aria-hidden': 'true' }),
    h('h1', { class: 'deal-title' }, 'Deal made!'),
    h('div', { class: 'deal-pair' },
      h('div', { class: 'dp a' }, logo(team.co, 'big')),
      h('div', { class: 'dp k' }, kindArt(d.kind, 'xl')),
      h('div', { class: 'dp b' }, logo(d.partner, 'big'))),
    h('div', { class: 'deal-kind' }, d.label),
    h('p', { class: 'lead-p' }, who),
    h('div', { class: 'card calm' }, h('b', {}, 'Now wait for the reveal.'), h('small', {}, 'Keep this open. Eyes on the big screen.')));
  if (ctx.fresh) setTimeout(() => confetti(main, 44, { sprite: confettiSprite() }), 150);
  return { main };
}

// ---------- eyes up ----------
export function eyesScreen(ctx) {
  const view = ctx.view;
  const team = view.team;
  return {
    main: h('div', { class: 'screen eyes' },
      h('div', { class: 'eyes-ring' }, h('span', { class: 'big-emoji xxl' }, '\u{1F440}')),
      h('h1', { class: 'eyes-title' }, 'Eyes up!'),
      h('p', { class: 'lead-p' }, 'Look at the big screen.'),
      eyesCard(team, eyesNote(view, ctx.ui && ctx.ui.dealKnown))),
  };
}

// a team with a deal waits for its card; a team with none is told so (its card comes after every deal)
const EYES_LINE = { coming: 'Your result is coming', none: 'No deal for your team. Watch the others.', watch: 'Watch for your company' };
function eyesCard(team, note) {
  if (!team || !team.co) return null;
  return h('div', { class: 'card calm' }, logo(team.co, 'chip'), h('b', {}, EYES_LINE[note] || EYES_LINE.watch), h('small', {}, 'Team ' + team.name));
}

// ---------- result ----------
const OUTCOME = {
  success: { title: 'Deal success!', sub: 'This one worked.', cls: 'success' },
  meh: { title: 'Meh.', sub: 'It worked a little.', cls: 'meh' },
  failed: { title: 'Deal failed', sub: 'This one went wrong.', cls: 'failed' },
  blocked: { title: 'Blocked!', sub: 'The regulators stopped it.', cls: 'blocked' },
};

export function resultScreen(ctx) {
  const view = ctx.view;
  const r = view.result;
  const team = view.team || {};
  if (!r) return eyesScreen(ctx);
  if (r.kind === 'solo') {
    return {
      // centred, with the same eyes art as "Eyes up!", so the card reads as "look up" and never as a half-empty screen
      main: h('div', { class: 'screen result solo' },
        h('div', { class: 'solo-card' },
          h('div', { class: 'eyes-ring' }, h('span', { class: 'big-emoji xxl' }, '\u{1F440}')),
          team.co ? logo(team.co, 'big') : null,
          h('h1', {}, 'No deal this round'),
          h('p', { class: 'lead-p' }, 'You stayed on your own.')),
        /^Real life:/i.test(String(r.text || ''))
          ? h('div', { class: 'card real' }, h('small', { class: 'card-k' }, 'REAL LIFE'), h('p', {}, String(r.text).replace(/^Real life:\s*/i, '')))
          : null,
        h('p', { class: 'foot-note next' }, 'Next: stay here. The class moves on together.'),
        h('p', { class: 'foot-note src' }, SOURCES_NOTE)),
    };
  }
  const key = r.blocked ? 'blocked' : r.outcome;
  const o = OUTCOME[key] || OUTCOME.failed;
  const fresh = ctx.fresh;
  const valueEl = h('b', { class: 'val-n' }, fresh ? '0' : String(r.value));
  if (fresh) setTimeout(() => countUp(valueEl, r.value, 900, (n) => (n > 0 ? '+' + n : String(n))), 700);
  else valueEl.textContent = r.value > 0 ? '+' + r.value : String(r.value);
  const stampFb = h('span', { class: 'stamp-fb' }, o.title);
  const matches = (r.matches || []).map((m) => h('span', { class: 'chip offer' }, '✓ ' + m));
  if (r.audience) matches.push(h('span', { class: 'chip aud' }, '✓ Same audience'));
  const real = r.real;
  const kept = keptPoints(r, BY_CO);
  // The fit chips are the GOOD news. On a failed or blocked deal they go under the risks, so they never read as the cause.
  const bad = key === 'failed' || key === 'blocked';
  const fit = h('div', { class: 'card why', style: '--d:1' },
    h('small', { class: 'card-k' }, 'WHAT FIT'),
    matches.length ? h('div', { class: 'chips' }, matches) : h('p', { class: 'note' }, 'Nothing fit.'));
  // the fit decides the WHY card's words (no fit: Strategic misalignment), like the projector; the match count if no fit
  const rFit = typeof r.fit === 'number' ? r.fit : (r.matches || []).length;
  const risks = (r.risks && r.risks.length) ? h('div', { class: 'risks' },
    h('small', { class: 'card-k' }, r.blocked ? 'WHAT STOPPED IT' : 'RISKS THAT HIT'),
    r.risks.map((k, i) => {
      // the points this risk took off the score (the projector shows the same number on its reveal)
      const pen = riskCost(k, r.blocked, BY_CO);
      return h('div', { class: 'risk-flip' + (pen > 0 ? ' has-pen' : ''), style: '--i:' + i },
        riskCard({ co: k.co, name: nameOf(k.co), term: k.term, label: k.label, text: k.text, note: knownNote(k, team.co, KNOWN_DILIGENCE_LABEL) }, false),
        pen > 0 ? h('b', { class: 'risk-pen', 'aria-label': 'minus ' + pen + ' points' }, '−' + pen) : null);
    })) : (bad && !r.blocked && r.cost > 0 ? h('div', { class: 'risks' },
    // no risk hit, so the price is what sank it: say so, like the projector's "No risks hit" card
    h('small', { class: 'card-k' }, 'WHY IT FAILED'),
    h('div', { class: 'card price-why' }, h('b', {}, priceWhy(r.dealKind, TERMS, rFit).label), h('p', {}, priceWhy(r.dealKind, TERMS, rFit).text))) : null);
  // a clean TEAM UP names the risk it dodged (what a BUY, else a MERGE, of the same pair takes, built by dodgeAlts), like the projector's
  // green card (present/logic.js dodgedText, the engine's own scoring, TERMS from data.js). Nothing when none was dodged.
  const dodged = !bad && !(r.risks && r.risks.length) && r.a && r.b ? dodgedText(r.dealKind, r.risks, safeAlts(r.a, r.b), TERMS) : '';
  const dodgedCard = dodged ? h('div', { class: 'card dodged', style: '--d:1' }, h('small', { class: 'card-k' }, 'NO RISKS HIT'), h('p', {}, dodged)) : null;
  const main = h('div', { class: 'screen result r-' + o.cls + (fresh ? ' fresh' : '') },
    h('div', { class: 'eyes-kicker' }, '👀 EYES UP! YOUR RESULT'),
    h('div', { class: 'res-top' },
      logo(team.co, 'big'), h('div', { class: 'res-kind' }, kindArt(r.dealKind, 'lg'), h('small', {}, r.label)), logo(r.partner, 'big')),
    h('div', { class: 'stamp-wrap' }, art(STAMP_ART[key], stampFb, 'stamp'), h('div', { class: 'stamp-text' }, h('h1', {}, o.title), h('p', {}, o.sub))),
    h('div', { class: 'score' }, h('small', {}, 'DEAL SCORE'), valueEl),
    // what the fit kept (the projector's KEEPS number), so the plus and the minuses on the card add up to the score
    kept != null ? h('div', { class: 'price-row kept' }, h('span', {}, 'Fit kept'), h('b', {}, kept > 0 ? '+' + kept : String(kept))) : null,
    // the price of this deal kind (the CFO's number) comes off the score, like the projector's PRICE chip
    r.cost > 0 ? h('div', { class: 'price-row' }, roleBadge('cfo', 'mini'), h('span', {}, 'Price'), h('b', {}, '\u2212' + r.cost)) : null,
    bad ? risks : fit,
    bad ? fit : risks,
    dodgedCard,
    real ? h('div', { class: 'card real', style: '--d:2' }, h('small', { class: 'card-k' }, 'REAL LIFE'),
      realHead(real, r.dealKind) ? h('p', { class: 'real-head' }, realHead(real, r.dealKind)) : null,
      h('p', {}, String(real.text).replace(/^Real life:\s*/i, '')),
      real.matched && real.kind ? h('p', { class: 'matched' }, '✅ You picked what really happened!') : null,
      real.note ? h('p', { class: 'real-note' }, real.note) : null) : null,
    h('p', { class: 'foot-note next', style: '--d:3' }, 'Next: stay here. The class moves on together.'),
    h('p', { class: 'foot-note src', style: '--d:3' }, SOURCES_NOTE));
  return { main };
}

// only the BUY (bigger company buys) and MERGE (close in size) the game allows, the same alt the projector uses
function safeAlts(a, b) { try { return dodgeAlts({ scoreDeal, canBuy, canMerge }, DATA, a, b); } catch { return null; } }

// ---------- drill ----------
const DRILL_STEPS = ['acquire', 'merge', 'ally'];
const DRILL_ASK = { acquire: 'If DoorDash BUYS Instacart', merge: 'If they MERGE', ally: 'If they TEAM UP' };
const DRILL_ART = { acquire: 'buy', merge: 'merge', ally: 'team' };

export function drillDone(ui) {
  const p = ui.drill.picks || {};
  return DRILL_STEPS.every((s) => p[s] && p[s].pro != null && p[s].con != null);
}

function drillTop(ctx, step) {
  const d = ctx.ui.drill;
  const names = DRILL.title.split(' + ');
  const pills = [...DRILL_STEPS, 'final'].map((s, i) => {
    const done = s === 'final' ? false : (d.picks[s] && d.picks[s].pro != null && d.picks[s].con != null);
    const locked = s === 'final' && !drillDone(ctx.ui);
    return h('button', {
      class: 'spill' + (s === step ? ' on' : '') + (done ? ' done' : '') + (locked ? ' lock' : ''), type: 'button',
      onclick: () => ctx.act.drillGo(s),
    }, done ? '✓' : (locked ? '\u{1F512}' : String(i + 1)), h('span', {}, s === 'final' ? 'FINAL' : DRILL.options[s].label));
  });
  return h('div', { class: 'drill-top' },
    h('div', { class: 'drill-title' }, logoByName('doordash', names[0], 'xs'), h('span', {}, '+'), logoByName('instacart', names[1] || 'Instacart', 'xs')),
    h('div', { class: 'spills' }, pills));
}

export function drillScreen(ctx) {
  const view = ctx.view;
  const d = ctx.ui.drill;
  if (view.drill?.answer) return { main: h('div', { class: 'screen sent' }, drillFeedback(view.drill, !!view.me)) };
  if (view.drill?.stage === 'intro') return {
    main: h('section', { class: 'screen center' }, h('h1', {}, 'DoorDash + Instacart'),
      h('p', { class: 'lead-p' }, 'Follow the grocery case on the projector. Your ballot opens here when the presenter is ready.')),
  };
  const sent = view.drill && view.drill.sent && !d.edit;
  if (sent) return drillSent(ctx);
  const step = d.step;
  if (step === 'intro') {
    return {
      main: h('div', { class: 'screen drill intro' },
        h('div', { class: 'chip-gold' }, 'STRATEGY DRILL'),
        h('h1', {}, 'One real deal.'),
        // the art carries both logos (drill.delivery), so no second logo row
        art('drill.delivery', '\u{1F6D2}', 'drill-art'),
        h('div', { class: 'card' }, h('p', { class: 'fact' }, 'Should DoorDash acquire Instacart, merge with it, or work with it as a partner?'))),
      dock: h('div', { class: 'dock' },
        h('p', { class: 'dock-task' }, 'Pick 1 FOR and 1 AGAINST for each path.'),
        h('button', { class: 'btn primary xl', type: 'button', onclick: () => ctx.act.drillGo('acquire') }, 'Start')),
    };
  }
  if (step === 'final') return drillFinal(ctx);
  const opt = DRILL.options[step];
  const pick = d.picks[step] || {};
  const card = (side, i, text) => h('button', {
    class: 'dcard ' + side + (pick[side === 'pro' ? 'pro' : 'con'] === i ? ' sel' : ''), type: 'button', style: '--i:' + i,
    onclick: () => ctx.act.drillPick(step, side, i),
  }, h('span', { class: 'mark' }, side === 'pro' ? '✓' : '✕'), h('span', { class: 'dt' }, text));
  const ready = pick.pro != null && pick.con != null;
  const nextStep = DRILL_STEPS[DRILL_STEPS.indexOf(step) + 1] || 'final';
  return {
    main: h('div', { class: 'screen drill step-' + step },
      drillTop(ctx, step),
      h('div', { class: 'dstep-head' }, kindArt(DRILL_ART[step], 'md'), h('div', {}, h('small', {}, DRILL_ASK[step]), h('h1', {}, opt.label))),
      h('h2', { class: 'dh pro' }, 'Pick 1 reason FOR'),
      h('div', { class: 'dlist' }, opt.pros.map((t, i) => card('pro', i, t))),
      h('h2', { class: 'dh con' }, 'Pick 1 reason AGAINST'),
      h('div', { class: 'dlist' }, opt.cons.map((t, i) => card('con', i, t)))),
    dock: h('div', { class: 'dock' }, h('button', {
      class: 'btn primary xl', type: 'button', disabled: ready ? null : true, onclick: () => ctx.act.drillGo(nextStep),
    }, ready ? (nextStep === 'final' ? 'Next: final pick' : 'Next: ' + DRILL.options[nextStep].label) : (pick.pro == null ? 'Pick a reason FOR' : 'Pick a reason AGAINST'))),
  };
}

function drillFinal(ctx) {
  const d = ctx.ui.drill;
  const done = drillDone(ctx.ui);
  const missing = DRILL_STEPS.filter((s) => !(d.picks[s] && d.picks[s].pro != null && d.picks[s].con != null));
  if (!done) {
    return {
      main: h('div', { class: 'screen drill' },
        drillTop(ctx, 'final'),
        h('div', { class: 'locked' }, h('div', { class: 'big-emoji xl' }, '\u{1F512}'), h('h1', {}, 'Final pick is locked'),
          h('p', { class: 'lead-p' }, 'Finish all six picks first.'),
          missing.map((s) => h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.act.drillGo(s) }, 'Finish step ' + (DRILL_STEPS.indexOf(s) + 1) + ': ' + DRILL.options[s].label)))),
    };
  }
  const sending = ctx.ui.sending;
  return {
    main: h('div', { class: 'screen drill final' },
      drillTop(ctx, 'final'),
      h('h1', {}, 'Weigh all three. Tap your pick.'),
      h('div', { class: 'klist' }, DRILL_STEPS.map((s) => {
        // Show the student's FOR and AGAINST selections side by side for all three paths.
        const rc = drillRecap(d.picks, DRILL.options, s);
        return h('button', {
          class: 'kbtn k-' + (s === 'acquire' ? 'buy' : (s === 'merge' ? 'merge' : 'contract')) + (sending === s ? ' busy' : ''), type: 'button', disabled: sending ? true : null,
          onclick: () => ctx.act.drillSend(s),
        }, kindArt(DRILL_ART[s], 'lg'), h('div', { class: 'kb-t' }, h('b', {}, DRILL.options[s].label),
          rc ? h('span', { class: 'recap pro' }, '✓ ' + rc.pro) : h('small', {}, DRILL_ASK[s]),
          rc ? h('span', { class: 'recap con' }, '✕ ' + rc.con) : null));
      }))),
  };
}

function drillSent(ctx) {
  const view = ctx.view;
  const fin = view.drill && view.drill.final;
  const main = h('div', { class: 'screen sent' + (ctx.fresh ? ' fresh' : '') },
    h('h1', {}, 'Sent!'),
    fin && DRILL.options[fin] ? h('div', { class: 'card calm' }, kindArt(DRILL_ART[fin], 'md'), h('div', {}, h('small', {}, 'Your final pick'), h('b', {}, DRILL.options[fin].label))) : null,
    h('p', { class: 'lead-p' }, 'Eyes up. Your result will appear when the presenters reveal the real-world choice.'),
    h('button', { class: 'link', type: 'button', onclick: () => ctx.act.drillChange() }, 'Change my pick'));
  return { main };
}

function drillFeedback(drill, seated) {
  if (!drill?.answer) return null;
  const pick = drill.sent && DRILL.options[drill.final]?.label;
  const answer = DRILL.options[drill.answer].label;
  const matched = drill.sent && drill.final === drill.answer;
  const title = matched ? 'Matched the real deal!' : pick ? 'Different from the real deal' : 'Real-world answer';
  return h('section', { class: 'drill-feedback' + (matched ? ' match' : pick ? ' different' : ''), 'aria-label': 'Exam drill result' },
    matched ? h('span', { class: 'drill-reward-check', 'aria-hidden': 'true' }, '✓') : null,
    h('h2', {}, title),
    h('p', {}, pick ? 'You chose ' + pick + '. ' : seated ? 'You did not submit a final pick. ' : 'Observing this case. No pick recorded. ', h('b', {}, 'Announced choice: ' + answer + '.')),
    h('p', {}, DRILL.answer.summary),
    matched ? h('p', {}, h('b', {}, 'Show this screen for candy.')) : null,
    h('details', {},
      h('summary', {}, 'Compare the three trade-offs'),
      h('ul', {}, DRILL_STEPS.map((key) => {
        const reasons = drillRecap(drill.picks, DRILL.options, key);
        return h('li', {}, h('b', {}, DRILL.options[key].label + ' '), DRILL.answer.examples[key],
          reasons ? h('p', {}, 'Your reasons for and against: ', reasons.pro, ' / ', reasons.con) : null);
      }))));
}

export function endedScreen(ctx) {
  return { main: h('div', { class: 'screen center' },
    h('h1', {}, 'Game ended'),
    h('p', { class: 'lead-p' }, 'Thanks for playing! You can close this tab.'),
    h('button', { class: 'btn ghost ended-join', type: 'button', onclick: () => ctx.act.changeRoom() }, 'Join another game')) };
}

// ---------- wrap ----------
export function wrapScreen(ctx) {
  const team = ctx.view.team;
  const st = wrapStats(ctx.view.wrap);   // null: no deals, so no 0% gauge (same words as the projector)
  const stats = st ? [
    h('div', { class: 'wrap-pct' }, h('b', {}, String(st.pct)), h('span', {}, '%')),
    h('p', { class: 'lead-p' }, st.failed + ' of ' + plural(st.total, 'deal') + ' failed or were blocked.'),
    h('div', { class: 'gauge' },
      h('div', { class: 'g-fill', style: '--w:' + st.pct + '%' }),
      h('div', { class: 'g-mark', style: 'left:' + st.bm + '%' }, h('span', {}, st.bm + '% benchmark'))),
  ] : [h('h1', { class: 'no-deals' }, 'Your room made no deals.')];
  return {
    main: h('div', { class: 'screen wrap' + (ctx.fresh ? ' fresh' : '') },
      h('small', { class: 'card-k' }, 'THIS ROOM'),
      drillFeedback(ctx.view.drill, !!ctx.view.me),
      ...stats,
      h('div', { class: 'thanks' }, team && team.co ? logo(team.co, 'chip') : null, h('h1', {}, 'Thanks for playing!'), h('p', { class: 'lead-p' }, 'Weigh all three options. Then pick and defend your choice.'))),
  };
}

// ---------- sheets (bottom pop-ups) ----------
export function voteSheet(ctx) {
  const b = ctx.view.vote;
  if (!b) return null;
  const incoming = b.type === 'incoming';
  const other = incoming ? b.from : b.to;
  const otherName = incoming ? b.fromName : b.toName;
  const hints = nudges(ctx.view, other, b.kind, incoming ? 'a' : 'b');   // incoming: they are the buyer
  const ceo = ctx.view.me && (ctx.view.me.roles || []).includes('ceo');
  const busy = voteBusy(ctx.ui.voting, b);
  const yes = incoming ? 'Accept' : 'Yes';
  const no = incoming ? 'Decline' : 'No';
  return h('div', { class: 'sheet vote' + (incoming ? ' incoming' : '') + '', role: 'dialog', 'aria-label': 'Team vote' },
    h('div', { class: 'grab' }),
    h('div', { class: 'sh-kicker' }, incoming ? '\u{1F4E8} INCOMING OFFER!' : '\u{1F5F3}️ TEAM VOTE'),
    h('div', { class: 'sh-pair' }, logo(other, 'big'), kindArt(b.kind, 'lg')),
    h('h2', { class: 'sh-title' }, b.text),
    h('p', { class: 'sh-line' }, ballotLine(b)),
    hints.length ? hintChips(hints) : null,
    ticks(ctx, b),
    countdownBar(b),
    tieLine(ceo, b.total) ? h('p', { class: 'note gold' }, '\u{1F451} ' + tieLine(ceo, b.total)) : null,
    h('div', { class: 'vbtns' },
      h('button', { class: 'btn yes xl' + (busy === 'yes' ? ' busy' : ''), type: 'button', disabled: busy ? true : null, onclick: () => ctx.act.vote(b.id, true) }, yes),
      h('button', { class: 'btn no xl' + (busy === 'no' ? ' busy' : ''), type: 'button', disabled: busy ? true : null, onclick: () => ctx.act.vote(b.id, false) }, no)),
    null);
}

export function pickSheet(ctx) {
  const co = ctx.ui.pickSheet;
  const c = co && BY_CO[co];
  if (!c) return null;
  const busy = ctx.ui.claiming;
  return h('div', { class: 'sheet pick', role: 'dialog' },
    h('div', { class: 'grab' }),
    h('div', { class: 'ps-top' }, product(co, 'ps-prod'), h('div', {}, logo(co, 'chip'), h('small', {}, tierLabel(c.tier) + ' company'))),
    h('h2', { class: 'sh-title' }, 'Pick ' + c.name + '?'),
    h('ul', { class: 'bul' }, c.strengths.slice(0, 3).map((s) => h('li', {}, s.text))),
    h('p', { class: 'note' }, 'Your whole group gets this company.'),
    h('div', { class: 'vbtns col' },
      h('button', { class: 'btn primary xl' + (busy ? ' busy' : ''), type: 'button', disabled: busy ? true : null, onclick: () => ctx.act.claim(co) }, 'Pick ' + c.name),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.act.closeSheet() }, 'Not this one')));
}

export function checkSheet(ctx) {
  const co = ctx.ui.checkSheet;
  const c = co && BY_CO[co];
  const left = ctx.view.intel && ctx.view.intel.dd ? ctx.view.intel.dd.left : 0;
  if (!c) return null;
  const busy = ctx.ui.checking;
  return h('div', { class: 'sheet check', role: 'dialog' },
    h('div', { class: 'grab' }),
    h('div', { class: 'ps-top' }, art('role.diligence', '\u{1F50D}', 'role-badge'), logo(co, 'chip')),
    h('h2', { class: 'sh-title' }, 'Check ' + c.name + '?'),
    h('p', { class: 'note' }, 'You have ' + plural(left, 'check') + ' left. It shows their hidden risk.'),
    h('div', { class: 'vbtns col' },
      h('button', { class: 'btn primary xl' + (busy ? ' busy' : ''), type: 'button', disabled: busy ? true : null, onclick: () => ctx.act.investigate(co) }, 'Yes, check ' + c.name),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.act.closeSheet() }, 'Not now')));
}

// ---------- role card reveal overlay ----------
export function roleOverlay(ctx) {
  const me = ctx.view.me;
  if (!me) return null;
  const info = ROLE_INFO[me.role] || {};
  // extra roles by name only (a solo player has 4): each intel tab head names its own video step (intelTabs .rl-video)
  const extra = (me.roles || []).slice(1).map((r) => (ROLE_INFO[r] || {}).label).filter(Boolean);
  return h('div', { class: 'overlay role-reveal' + (ctx.roleFresh === false ? ' settled' : ''), role: 'dialog', 'aria-label': 'Your role' },
    h('div', { class: 'rr-glow' }),
    h('div', { class: 'rr-card' },
      h('div', { class: 'rr-inner' },
        h('div', { class: 'rr-face back' }, h('span', {}, '?')),
        h('div', { class: 'rr-face front' },
          h('small', {}, 'YOU ARE THE'),
          roleBadge(me.role, 'rr-badge'),
          h('h1', {}, info.label || me.role),
          h('p', { class: 'rr-line' }, info.line + '.'),
          h('p', { class: 'rr-video' }, 'Video step: ' + (info.video || '').toLowerCase()),
          extra.length ? h('p', { class: 'rr-extra' }, 'You also see: ' + extra.join(', ')) : null))),
    h('button', { class: 'btn primary xl rr-go', type: 'button', onclick: () => ctx.act.dismissRole() }, 'Show my intel'));
}

export { TIERS, COMPANIES, RISK_EMOJI, KIND_EMOJI };
