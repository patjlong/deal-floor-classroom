// THE DEAL FLOOR phone: private intel panels, one per role. Every fact comes from the engine view / data.js.
import { h } from './ui.js';
import { art, logo, kindArt, BY_CO, RISK_EMOJI } from './art.js';
import { TERMS, KINDS } from '../shared/data.js';
import { RISK_SIDE, riskApplies, KNOWN_DILIGENCE_LABEL } from '../shared/engine.js';

export const ROLE_INFO = {
  ceo:   { label: 'CEO',              tab: 'CEO',         line: 'Sets the strategy',      video: 'Develop a clear strategy' },
  cfo:   { label: 'CFO',              tab: 'CFO',         line: 'Knows the prices',       video: 'Secure financing' },
  dd:    { label: 'Due Diligence',    tab: 'Diligence',   line: 'Finds hidden risks',     video: 'Conduct due diligence' },
  integ: { label: 'Integration Lead', tab: 'Integration', line: 'Sees who fits',          video: 'Plan for integration' },
  board: { label: 'Board Member',     tab: 'Board',       line: 'Watches the regulators', video: 'Seek legal and financial advice' },
};

const KIND_SHORT = { buy: 'BUY', merge: 'MERGE', contract: 'Contract', stake: 'Stake', jv: 'Joint venture' };
const TIER_LABEL = { startup: 'Startup', mid: 'Mid-size', large: 'Large', giant: 'Giant' };
export const tierLabel = (t) => TIER_LABEL[t] || '';

function chips(list, cls) {
  return h('div', { class: 'chips' }, (list || []).map((t) => h('span', { class: 'chip ' + (cls || '') }, t.label || t)));
}

function stars(n) {
  const s = h('span', { class: 'stars', 'aria-label': n + ' of 5 stars' });
  for (let i = 1; i <= 5; i++) s.append(h('i', { class: i <= n ? 'on' : '' }, '★'));
  return s;
}

function ceoPanel(intel) {
  const c = BY_CO[intel.co];
  return h('div', { class: 'panel' },
    h('h3', { class: 'ptitle' }, 'We need'),
    chips(intel.needs, 'need'),
    h('h3', { class: 'ptitle' }, 'We offer'),
    chips(intel.offers, 'offer'),
    intel.tieBreak ? h('p', { class: 'note gold' }, '\u{1F451} If your team ties, your YES decides.') : null,
    c ? h('div', { class: 'about' },
      h('h3', { class: 'ptitle' }, 'About ' + c.name),
      h('ul', { class: 'bul' }, c.strengths.map((s) => h('li', {}, s.text))),
      h('p', { class: 'weak' }, h('b', {}, 'Weak spot: '), c.weakness.text),
      // the team's own risk card (data.js): it can cost points on a deal it triggers, so the team weighs it before voting
      c.risk ? h('h3', { class: 'ptitle' }, 'Your own risk') : null,
      c.risk ? riskCard(ownRisk(c), false, true) : null) : null);
}

// This company's own risk card, in the shape riskCard takes (the same fields Due Diligence gets for other companies).
function ownRisk(c) {
  return {
    co: c.id, name: c.name, term: c.risk.term, label: TERMS[c.risk.term], text: c.risk.text,
    triggers: c.risk.triggers.map((k) => ({ kind: k, label: KINDS[k] ? KINDS[k].label : k })),
    side: RISK_SIDE[c.risk.term] || null,
  };
}

function cfoPanel(intel) {
  return h('div', { class: 'panel' },
    h('p', { class: 'note' }, 'Price of each deal. ', h('span', { class: 'pill-red' }, 'Red'), ' = costs more than it earns.'),
    h('div', { class: 'cfo-list' }, (intel.rows || []).map((r) => h('div', { class: 'cfo-row' },
      h('div', { class: 'row-head' }, logo(r.co, 'sm'), h('b', {}, r.name)),
      h('div', { class: 'cfo-cells' }, r.options.map((o) => h('div', {
        class: 'cfo-cell' + (o.tooExpensive ? ' bad' : '') + (o.allowed ? '' : ' off'),
      }, h('span', { class: 'cl' }, KIND_SHORT[o.kind] || o.label),
        h('span', { class: 'cv' }, o.allowed ? (o.level === 0 ? 'free' : o.costLabel) : 'no'))))))));
}

function ddPanel(intel, ctx) {
  const left = intel.left;
  const live = !!(ctx && ctx.view && ctx.view.phase === 'deal');   // the engine takes checks only in the window
  const dots = h('div', { class: 'dots' });
  for (let i = 0; i < intel.limit; i++) dots.append(h('i', { class: i < intel.used ? 'used' : '' }));
  const targets = intel.targets.filter((t) => !t.done);
  return h('div', { class: 'panel' },
    h('div', { class: 'dd-head' }, dots, h('span', {}, left > 0 ? 'Your team can check ' + left + ' more' : 'Your team used both checks')),
    (intel.picks || []).map((p) => riskCard(foundPick(p), true)),
    left > 0
      ? h('div', {},
        h('h3', { class: 'ptitle' }, live ? 'Tap a company to check it' : 'Checks open when the clock starts'),
        h('div', { class: 'dd-grid' + (live ? '' : ' wait') }, targets.map((t) => h('button', {
          class: 'dd-btn', type: 'button', disabled: live ? null : true, onclick: live ? () => ctx.act.askCheck(t.co) : null,
        }, logo(t.co, 'sm'), h('span', {}, live ? 'Check' : '\u{1F512}')))))
      : h('p', { class: 'note gold' }, 'Tell your team what you found!'));
}

// A card the Due Diligence lead found is not "Poor due diligence" on that lead's own phone: it was checked. Same label
// the reveal gives a checked card (engine KNOWN_DILIGENCE_LABEL).
export function foundPick(p) {
  return p && p.term === 'diligence' ? { ...p, label: KNOWN_DILIGENCE_LABEL } : p;
}

// The team's own Regulatory issues card (data.js), for the Board Member: it hits a BUY or MERGE that is not blocked.
function ownRegulatory(coId) {
  const c = BY_CO[coId];
  return c && c.risk && c.risk.term === 'regulatory' ? c : null;
}

// In a BUY or stake some risks hit only one side (the engine's riskApplies). The card says which.
const DIRECTIONAL = ['buy', 'stake'];
const SIDE_LINE = { buyer: 'In a BUY or stake: only when they buy.', target: 'In a BUY or stake: only when they are bought.' };
const SIDE_LINE_OWN = { buyer: 'In a BUY or stake: only when you buy.', target: 'In a BUY or stake: only when you are bought.' };
// Does this checked risk hit a deal of `kind` where the checked company is on `side` ('a' buyer, 'b' target)?
function riskHits(p, kind, side) {
  if (!kind || !(p.triggers || []).some((t) => t.kind === kind)) return false;
  if (!DIRECTIONAL.includes(kind)) return true;
  if (p.side === 'buyer') return side === 'a';
  if (p.side === 'target') return side === 'b';
  return true;
}

export function riskCard(p, big, own) {
  const sides = own ? SIDE_LINE_OWN : SIDE_LINE;
  return h('div', { class: 'risk-card' + (big ? ' big' : '') },
    art('risk.' + p.term, RISK_EMOJI[p.term] || '⚠️', 'risk-art'),
    h('div', { class: 'rbody' },
      h('div', { class: 'rco' }, p.name || (BY_CO[p.co] && BY_CO[p.co].name) || ''),
      h('div', { class: 'rterm' }, p.label),
      h('div', { class: 'rtext' }, p.text),
      p.triggers ? h('div', { class: 'rtrig' }, h('span', {}, 'Triggered by'), h('div', { class: 'chips' }, p.triggers.map((t) => h('span', { class: 'chip trig' }, t.label))))
        : p.triggers === null ? h('div', { class: 'rside' }, 'Can’t hit you: only a Large or Giant partner triggers it.') : null,
      p.note ? h('div', { class: 'rside' }, p.note) : null,
      sides[p.side] && (p.triggers || []).some((t) => DIRECTIONAL.includes(t.kind)) ? h('div', { class: 'rside' }, sides[p.side]) : null));
}

function integPanel(intel) {
  const rows = [...(intel.rows || [])].sort((a, b) => b.fit - a.fit);
  return h('div', { class: 'panel' },
    h('p', { class: 'note' }, 'How well each company fits yours. Best first.'),
    h('div', { class: 'integ-list' }, rows.map((r) => h('div', { class: 'integ-row' },
      // no fit at all (engine stars 0): say so in words, not 5 empty stars
      h('div', { class: 'row-head' }, logo(r.co, 'sm'), h('b', {}, r.name), r.stars === 0 ? h('span', { class: 'nofit' }, 'No fit') : stars(r.stars)),
      r.theyOffer.length ? h('div', { class: 'lead' }, h('span', {}, 'They bring'), chips(r.theyOffer, 'offer')) : null,
      r.iOffer.length ? h('div', { class: 'lead' }, h('span', {}, 'You bring'), chips(r.iOffer, 'need')) : null,
      r.audience ? h('div', { class: 'lead' }, h('span', { class: 'chip aud' }, '✓ Same audience')) : null))));
}

function boardPanel(intel) {
  const mine = intel.mine || [];
  const others = (intel.pairs || []).filter((p) => !p.mine);
  const reg = ownRegulatory(intel.co);
  return h('div', { class: 'panel' },
    h('h3', { class: 'ptitle' }, 'Blocked by regulators'),
    mine.length
      ? h('div', {}, h('p', { class: 'note' }, 'You can’t BUY or MERGE with:'),
        h('div', { class: 'blocked-mine' }, mine.map((id) => h('div', { class: 'bm' }, logo(id, 'sm'), h('b', {}, (BY_CO[id] || {}).name || id)))))
      : h('p', { class: 'note ok' }, '✅ None of your BUY or MERGE deals is blocked.'),
    h('p', { class: 'note' }, 'TEAM UP is never blocked.'),
    // a deal that is not blocked can still cost points: the team's own Regulatory issues card
    reg ? h('h3', { class: 'ptitle' }, 'Your own risk') : null,
    reg ? riskCard(ownRisk(reg), false, true) : null,
    others.length ? h('h3', { class: 'ptitle' }, 'Other blocked pairs') : null,
    h('div', { class: 'pairs' }, others.map((p) => h('div', { class: 'pair' },
      logo(p.a, 'xs'), h('span', { class: 'x' }, '✕'), logo(p.b, 'xs'),
      h('span', { class: 'ind' }, (p.industry || []).join(', '))))));
}

export function intelPanel(role, intel, ctx) {
  if (!intel) return h('div', { class: 'panel' }, h('p', { class: 'note' }, 'Nothing to see yet.'));
  switch (role) {
    case 'ceo': return ceoPanel(intel);
    case 'cfo': return cfoPanel(intel);
    case 'dd': return ddPanel(intel, ctx);
    case 'integ': return integPanel(intel);
    case 'board': return boardPanel(intel);
    default: return h('div', { class: 'panel' });
  }
}

// Role-flavoured one-line hints for a deal with `other` (a company id) of `kind`. Used on vote pop-ups and the propose flow.
// otherSide: 'b' when `other` is the target (our proposal, the default), 'a' when `other` is the buyer (an incoming offer).
export function nudges(view, other, kind, otherSide = 'b') {
  const out = [];
  const intel = view.intel || {};
  if (intel.cfo) {
    const row = (intel.cfo.rows || []).find((r) => r.co === other);
    const opt = row && kind ? row.options.find((o) => o.kind === kind) : null;
    let bad = opt && opt.tooExpensive;
    // the CFO row prices a BUY with us as the buyer (our own risk as the buyer counts). An offer where THEY buy us:
    // our own risk counts only if it hits the target side (the engine's riskApplies), so price it that way.
    if (opt && kind === 'buy' && otherSide === 'a') {
      const me = BY_CO[intel.cfo.co];
      const partner = BY_CO[other];
      const own = me && me.risk && partner && riskApplies(me, 'buy', 'b', partner) ? me.risk.penalty : 0;
      bad = opt.cost + own > opt.payoff;
    }
    if (opt) out.push(bad
      ? { cls: 'bad', text: 'CFO: costs more than it earns' }
      : { cls: 'good', text: 'CFO: price ' + (opt.level === 0 ? 'free' : opt.costLabel) });
  }
  if (intel.integ) {
    const row = (intel.integ.rows || []).find((r) => r.co === other);
    if (row && row.stars === 0) out.push({ cls: 'bad', text: 'Fit: none' });
    else if (row) out.push({ cls: row.stars >= 3 ? 'good' : 'warn', text: 'Fit: ' + row.stars + (row.stars === 1 ? ' star' : ' stars') });
  }
  if (intel.board) {
    const blocked = (intel.board.mine || []).includes(other);
    // not blocked, but our own Regulatory issues card (data.js) hits this deal: no green light
    const reg = ownRegulatory(intel.board.co);
    const regHit = !!(kind && reg && BY_CO[other] && riskApplies(reg, kind, otherSide === 'a' ? 'b' : 'a', BY_CO[other]));
    const regChip = { cls: 'bad', text: 'Board: ' + (reg ? TERMS[reg.risk.term] : '') };
    if (blocked && (kind === 'buy' || kind === 'merge')) out.push({ cls: 'bad', text: 'Board: regulators block this' });
    else if (regHit) { if (!intel.ceo) out.push(regChip); }   // a phone with the CEO tab already says "Our own risk"
    else if (kind === 'buy' || kind === 'merge') out.push({ cls: 'good', text: 'Board: not blocked' });
    else if (!kind && blocked) out.push({ cls: 'bad', text: 'Board: BUY and MERGE blocked' });
  }
  if (intel.ceo && kind) {
    // our own risk card (CEO tab): does this deal trigger it? We are the buyer ('a') unless `other` is.
    const me = BY_CO[intel.ceo.co];
    const partner = BY_CO[other];
    if (me && me.risk && partner && riskApplies(me, kind, otherSide === 'a' ? 'b' : 'a', partner)) out.push({ cls: 'bad', text: 'Our own risk: ' + TERMS[me.risk.term] });
  }
  if (intel.dd) {
    const p = (intel.dd.picks || []).find((x) => x.co === other);
    if (p) {
      const hit = riskHits(p, kind, otherSide);
      if (!kind) out.push(p.triggers ? { cls: 'warn', text: 'Risk found: ' + p.label } : { cls: 'warn', text: 'Risk found, can’t hit you' });
      else out.push(hit ? { cls: 'bad', text: 'Risk found: ' + p.label } : { cls: 'warn', text: 'Risk found, not triggered here' });
    }
  }
  return out;
}

export { kindArt };
