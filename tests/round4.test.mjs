// Round 4 fixes outside the room object: admin `kick` names its target, and the presenter key never goes in a URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DATA from '../shared/data.js';
import { createGame, handle, ERR, viewFor } from '../shared/engine.js';
import { connect } from '../shared/client.js';

const T = 1000000;
let n = 0;
const go = (s, msg, now = T) => handle(s, { id: 'r4-' + ++n, ...msg }, now);

test('r4 kick: removes the player named in `target`, whatever `dev` says; an unknown target is refused', () => {
  let s = createGame(DATA);
  for (const d of ['a', 'b']) s = go(s, { t: 'join', grp: 2, dev: d }).state;
  // the room always sets dev to the presenter's own connection
  const r = go(s, { t: 'admin', op: 'kick', target: 'a', dev: 'pres-dev' });
  assert.equal(r.err, undefined);
  assert.equal(r.state.players.a, undefined);
  assert.ok(r.state.players.b);
  assert.deepEqual(r.state.teams[2].members, ['b']);
  // the old shape (only dev) never removes anyone
  const old = go(s, { t: 'admin', op: 'kick', dev: 'a' });
  assert.equal(old.ok, false);
  assert.equal(old.reason, ERR.noPlayer);
  assert.ok(old.state.players.a);
  for (const target of ['nobody', 'bot-12-1', '__proto__', 7, undefined]) {
    assert.equal(go(s, { t: 'admin', op: 'kick', target, dev: 'pres-dev' }).ok, false, 'target ' + String(target));
  }
});

test('r4 client: the presenter key rides in the socket subprotocol and the poll header, never in a URL', async () => {
  const opened = [];
  class CaptureWS {
    constructor(url, protocols) { opened.push({ url, protocols }); setTimeout(() => { if (this.onclose) this.onclose({ code: 1006 }); }, 5); }
    send() {}
    close() {}
  }
  const polls = [];
  const fetch = (url, init = {}) => {
    polls.push({ url, init });
    return new Promise((resolve, reject) => { if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  };
  const key = 'fixture'.repeat(5);
  const conn = connect({ room: 'ABCD', dev: 'pres-x', key, base: 'http://x', WebSocket: CaptureWS, fetch });
  const t0 = performance.now();
  while (polls.length === 0 && performance.now() - t0 < 6000) await new Promise((r) => setTimeout(r, 20));
  conn.close();
  assert.ok(opened.length >= 1);
  for (const o of opened) {
    assert.equal(o.url.includes(key), false, o.url);
    assert.deepEqual(o.protocols, ['df', 'dfk.' + key]);
  }
  assert.ok(polls.length >= 1, 'fell back to polling');
  for (const p of polls) {
    assert.equal(p.url.includes(key), false, p.url);
    assert.equal(p.init.headers['x-df-key'], key);
  }
  // a phone sends no key and no subprotocol
  opened.length = 0;
  const phone = connect({ room: 'ABCD', dev: 'ph-x', base: 'http://x', WebSocket: CaptureWS, fetch });
  while (opened.length === 0 && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 20));
  phone.close();
  assert.equal(opened[0].protocols, undefined);
});

test('r4 addTime: an unconfirmed cut that would leave 5 s or less is refused; a confirmed one is not', () => {
  let s = createGame(DATA);
  s = go(s, { t: 'join', grp: 1, dev: 'a' }).state;
  s = go(s, { t: 'admin', op: 'step', step: 3, dev: 'pres' }).state;
  assert.equal(s.phase, 'deal');
  const left = s.dealEndsAt - T;
  // cut the clock to 33 s left (confirmed, as the presenter's second press)
  s = go(s, { t: 'admin', op: 'addTime', seconds: -Math.round((left - 33000) / 1000), confirm: true, dev: 'pres' }).state;
  assert.equal(s.dealEndsAt - T, 33000);
  // a late, unconfirmed -30 would leave 3 s: refused, clock unchanged
  const late = go(s, { t: 'admin', op: 'addTime', seconds: -30, confirm: false, dev: 'pres' });
  assert.equal(late.ok, false);
  assert.equal(late.reason, ERR.almostOut);
  assert.equal(late.state.dealEndsAt - T, 33000);
  // an old page that sends no confirm at all is held to the same rule
  assert.equal(go(s, { t: 'admin', op: 'addTime', seconds: -30, dev: 'pres' }).ok, false);
  // the confirmed press goes through
  const ok = go(s, { t: 'admin', op: 'addTime', seconds: -30, confirm: true, dev: 'pres' });
  assert.notEqual(ok.ok, false);
  assert.equal(ok.state.dealEndsAt - T, 3000);
  // an unconfirmed cut that leaves more than 5 s is fine, and adding time never needs a confirm
  assert.notEqual(go(s, { t: 'admin', op: 'addTime', seconds: -27, dev: 'pres' }).ok, false);
  assert.notEqual(go(s, { t: 'admin', op: 'addTime', seconds: 30, dev: 'pres' }).ok, false);
  // paused: the same rule on the paused time left
  let p = go(s, { t: 'admin', op: 'pause', dev: 'pres' }).state;
  assert.equal(go(p, { t: 'admin', op: 'addTime', seconds: -30, dev: 'pres' }).ok, false);
  assert.equal(go(p, { t: 'admin', op: 'addTime', seconds: -30, confirm: true, dev: 'pres' }).state.pausedLeft, 3000);
});

test('r4 view.log: a voteResult carries its ballot id and the yes / no counts', () => {
  let s = createGame(DATA);
  for (const d of ['a', 'b']) s = go(s, { t: 'join', grp: 1, dev: d }).state;
  s = go(s, { t: 'claim', co: 'nike', dev: 'a' }).state;
  s = go(s, { t: 'join', grp: 2, dev: 'c' }).state;
  s = go(s, { t: 'claim', co: 'skims', dev: 'c' }).state;
  s = go(s, { t: 'admin', op: 'step', step: 3, dev: 'pres' }).state;
  s = go(s, { t: 'propose', to: 'skims', kind: 'buy', dev: 'a' }, T + 1000).state;
  s = go(s, { t: 'vote', yes: true, dev: 'a' }, T + 2000).state;
  s = go(s, { t: 'vote', yes: false, dev: 'b' }, T + 3000).state;
  const log = viewFor(s, 'b').log || [];
  const r = log.find((e) => e.type === 'voteResult');
  assert.ok(r, 'a voteResult is in the log: ' + JSON.stringify(log.map((e) => e.type)));
  assert.equal(typeof r.ballot, 'string');
  assert.equal(r.yes, 1);
  assert.equal(r.no, 1);
});
