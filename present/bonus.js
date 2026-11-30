import { $, $$, S, demo, esc, rankingRows, teamCompany } from './common.js';

const REASONS = {
  discussion: 'Good discussion',
  negotiation: 'Strong negotiation',
  teamwork: 'Teamwork',
  diligence: 'Due diligence',
};
const dialog = $('#bonusDialog');
const trigger = $('#awardBonus');
const group = $('#bonusGroup');
const reasons = $('#bonusReasons');
const status = $('#bonusStatus');
let pending = null;

export const bonusOpen = () => dialog.open;
const canAward = () => demo === null && S.started && S.key && S.conn && S.step === 4 &&
  !S.revealHold && S.view?.phase === 'reveal' && rankingRows().length > 0;

function report(message) {
  if (status.textContent !== message) status.textContent = message;
}

function finishAward(change, message) {
  clearTimeout(change.timer);
  pending = null;
  report(message);
}

export function leaveBonus() {
  clearTimeout(pending?.timer);
  pending = null;
  if (dialog.open) dialog.close();
}

export function updateBonus() {
  const available = !!canAward();
  trigger.hidden = !available;
  if (!S.started || S.step !== 4) { leaveBonus(); return; }
  const rows = rankingRows();
  if (pending?.ack && rows.some(row => row.grp === pending.grp &&
    !!row.awards?.includes(pending.reason) === pending.on)) {
    const change = pending;
    finishAward(change, `${REASONS[change.reason]} ${change.on ? 'awarded to' : 'removed from'} Group ${change.grp}.`);
  }
  if (!dialog.open) return;

  const options = rows.slice().sort((a, b) => a.grp - b.grp).map(row => {
    const company = teamCompany(row);
    return `<option value="${esc(row.grp)}">Group ${esc(row.grp)}${company ? ' · ' + esc(company) : ''}</option>`;
  }).join('');
  if (group.dataset.options !== options) {
    const selected = group.value;
    group.innerHTML = '<option value="">Choose a group</option>' + options;
    group.value = rows.some(row => String(row.grp) === selected) ? selected : '';
    group.dataset.options = options;
  }
  const row = rows.find(row => String(row.grp) === group.value);
  const total = $('#bonusTotal');
  const points = row ? `Floor points: ${row.manual || 0}` : '';
  if (total.textContent !== points) total.textContent = points;
  for (const button of $$('button[data-reason]', reasons)) {
    const reason = button.dataset.reason;
    const marked = row?.awards?.includes(reason);
    const mark = row ? marked ? 'Awarded +1' : 'Available +1' : '';
    const markText = button.previousElementSibling;
    if (markText.textContent !== mark) markText.textContent = mark;
    const action = marked ? 'Undo' : 'Award +1';
    if (button.textContent !== action) button.textContent = action;
    const label = marked ? `Undo ${REASONS[reason]}` : `Award +1 for ${REASONS[reason]}`;
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    const disabled = String(!available || !row || !!pending);
    if (button.getAttribute('aria-disabled') !== disabled) button.setAttribute('aria-disabled', disabled);
  }
  if (!available) report('Bonus awards are available during the Stage 4 reveal.');
}

async function changeAward(event) {
  const button = event.target.closest('button[data-reason]');
  if (!button || button.getAttribute('aria-disabled') === 'true' || !canAward() || pending) return;
  const row = rankingRows().find(row => String(row.grp) === group.value);
  if (!row) return;
  const reason = button.dataset.reason;
  const change = { grp: row.grp, reason, on: !row.awards?.includes(reason) };
  pending = change;
  report(`Saving Group ${row.grp} award…`);
  updateBonus();
  const result = await S.actions.admin({ op: 'awardBonus', grp: change.grp, reason, on: change.on });
  if (pending !== change) return;
  if (!result?.ok) {
    finishAward(change, result?.reason || 'Could not confirm the award. Check the group’s marks before trying again.');
    updateBonus();
    return;
  }
  change.ack = true;
  change.timer = setTimeout(() => {
    finishAward(change, 'The game accepted the request. The group’s marks have not refreshed yet.');
    updateBonus();
  }, 6000);
  updateBonus();
}

export function setupBonus() {
  reasons.innerHTML = Object.entries(REASONS).map(([reason, label]) =>
    `<li><b>${label}</b><span></span><button class="chipbtn" type="button" data-reason="${reason}">Award +1</button></li>`).join('');
  trigger.addEventListener('click', () => {
    if (!canAward() || dialog.open) return;
    group.value = '';
    report(pending ? `Saving Group ${pending.grp} award…` : '');
    dialog.showModal();
    updateBonus();
  });
  group.addEventListener('change', updateBonus);
  reasons.addEventListener('click', changeAward);
  dialog.addEventListener('close', () => (trigger.hidden ? $('#screen') : trigger).focus({ preventScroll: true }));
}
