// shared/client.js transport details that need no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, roomExists } from '../shared/client.js';

test('client: a POST /msg that hangs is cut off and retried with the same message id', async () => {
  const msgBodies = [];
  const never = (signal) => new Promise((resolve, reject) => {
    if (signal) signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const fetch = async (url, init = {}) => {
    if (url.includes('/msg')) {
      msgBodies.push(JSON.parse(init.body));
      if (msgBodies.length === 1) return new Promise(() => {});   // the first try stalls and ignores the abort
      return { status: 200, json: async () => ({ ok: true, reason: '' }) };
    }
    return never(init.signal);                                     // the long-poll just waits
  };
  const conn = connect({ room: 'ABCD', dev: 'phone1', base: 'http://x', WebSocket: null, fetch, postTimeoutMs: 200 });
  const t0 = performance.now();
  const r = await conn.send({ t: 'claim', co: 'nike' });
  conn.close();
  assert.equal(r.ok, true);
  assert.ok(performance.now() - t0 < 3000, 'answered in ' + Math.round(performance.now() - t0) + ' ms');
  assert.equal(msgBodies.length, 2);
  assert.equal(msgBodies[0].msg.id, msgBodies[1].msg.id);
});

test('client: a dropped socket retries an unacknowledged vote immediately with the same id', async () => {
  let socketMessage;
  let postedMessage;
  let ready;
  const connected = new Promise((resolve) => { ready = resolve; });
  class DroppingSocket {
    constructor() {
      queueMicrotask(() => {
        this.onopen();
        this.onmessage({ data: JSON.stringify({ t: 'view', view: { v: 2, gen: 0, seq: 1 } }) });
      });
    }
    send(raw) {
      socketMessage = JSON.parse(raw);
      queueMicrotask(() => this.onclose({ code: 1006 }));
    }
    close() {}
  }
  const conn = connect({
    room: 'ABCD', dev: 'phone1', base: 'http://x', WebSocket: DroppingSocket, onState: ready,
    fetch: async (url, init) => {
      assert.ok(url.endsWith('/msg'));
      postedMessage = JSON.parse(init.body).msg;
      return { status: 200, json: async () => ({ ok: true }) };
    },
  });
  let timer;
  try {
    await connected;
    const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(null), 1000); });
    assert.deepEqual(await Promise.race([conn.send({ t: 'vote', yes: true }), deadline]), { ok: true, reason: '' });
    const { rid, ...sent } = socketMessage;
    assert.ok(rid);
    assert.deepEqual(postedMessage, sent);
  } finally {
    clearTimeout(timer);
    conn.close();
  }
});

test('client: three stalled tries give up with a plain reason instead of waiting forever', async () => {
  let calls = 0;
  const fetch = async (url, init = {}) => {
    if (url.includes('/msg')) { calls += 1; return new Promise(() => {}); }
    return new Promise((resolve, reject) => { if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  };
  const conn = connect({ room: 'ABCD', dev: 'phone2', base: 'http://x', WebSocket: null, fetch, postTimeoutMs: 100 });
  const r = await conn.send({ t: 'investigate', co: 'poppi' });
  conn.close();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'No connection. Trying again.');
  assert.equal(calls, 3);
});

test('client: a poll whose body stalls after its headers is cut off and the loop keeps polling', async () => {
  let polls = 0;
  const statuses = [];
  const fetch = async (url, init = {}) => {
    polls += 1;
    if (polls === 1) return { status: 200, json: async () => ({ ok: true, v: 1, view: { v: 2, gen: 0, seq: 1 } }) };
    if (polls === 2) return { status: 200, json: () => new Promise(() => {}) };   // headers came, the body never does
    return new Promise((resolve, reject) => { if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  };
  const conn = connect({
    room: 'ABCD', dev: 'phone3', base: 'http://x', WebSocket: null, fetch, pollTimeoutMs: 150, onStatus: (s) => statuses.push(s),
  });
  const t0 = performance.now();
  while (polls < 3 && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 20));
  conn.close();
  assert.ok(polls >= 3, 'polls: ' + polls);
  assert.ok(statuses.includes('reconnecting'), 'the stall showed as reconnecting: ' + statuses.join(','));
});

test('client: sockets that open and drop at once count as failures and switch the phone to polling', async () => {
  let opens = 0;
  let polls = 0;
  class FlapWS {
    constructor() {
      opens += 1;
      setTimeout(() => { if (this.onopen) this.onopen(); setTimeout(() => { if (this.onclose) this.onclose({ code: 1006 }); }, 10); }, 5);
    }
    send() {}
    close() {}
  }
  const fetch = async (url, init = {}) => {
    if (url.includes('/poll')) polls += 1;
    return new Promise((resolve, reject) => { if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  };
  const conn = connect({ room: 'ABCD', dev: 'phone4', base: 'http://x', WebSocket: FlapWS, fetch });
  const t0 = performance.now();
  while (polls === 0 && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
  const mode = conn.mode;
  conn.close();
  assert.equal(mode, 'poll');
  assert.ok(polls >= 1, 'polls: ' + polls);
  assert.ok(opens <= 3, 'socket opens before the fallback: ' + opens);
});

test('client: roomExists says false only for the room service\'s own 404, null when it cannot tell', async () => {
  const res = (status, body) => ({ status, json: async () => { if (body === undefined) throw new Error('not json'); return body; } });
  const check = (r) => roomExists('ABCD', { base: 'http://x', fetch: async () => { if (r instanceof Error) throw r; return r; } });
  assert.equal(await check(res(200, { ok: true, exists: true })), true, 'the room answered');
  assert.equal(await check(res(404, { ok: false, reason: 'No such room.' })), false, 'the room says it does not exist');
  assert.equal(await check(res(404, { ok: false, reason: 'Not found.' })), null, 'another 404');
  assert.equal(await check(res(404)), null, 'a 404 page that is not JSON');
  assert.equal(await check(res(500, { ok: false, reason: 'Something went wrong. Try again.' })), null, 'a 500 from an overloaded room');
  assert.equal(await check(res(502)), null, 'a gateway page');
  assert.equal(await check(res(200, { ok: false })), null, 'a 200 that is not the room\'s answer');
  assert.equal(await check(new Error('offline')), null, 'no network');
});

test('client: the poll loop and POST call the room gone only for the room service\'s own "No such room."', async () => {
  const res = (status, body) => ({ status, json: async () => { if (body === undefined) throw new Error('not json'); return body; } });
  const hang = (init) => new Promise((resolve, reject) => { if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  // poll: a proxy 404 page, then another 404 with JSON: neither is gone; then the room's own 404 is
  async function pollRun(answers) {
    let polls = 0;
    const goneSeen = [];
    const fetch = async (url, init = {}) => {
      if (!url.includes('/poll')) return hang(init);
      const a = answers[polls];
      polls += 1;
      return a === undefined ? hang(init) : a;
    };
    const conn = connect({ room: 'ABCD', dev: 'phone404', base: 'http://x', WebSocket: null, fetch, onGone: (r) => goneSeen.push(r) });
    const t0 = performance.now();
    while (polls < answers.length + 1 && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 20));
    conn.close();
    return { polls, goneSeen };
  }
  const a = await pollRun([res(404), res(404, { ok: false, reason: 'Not found.' })]);
  assert.ok(a.polls >= 3, 'kept polling: ' + a.polls);
  assert.deepEqual(a.goneSeen, [], 'a stray 404 is not gone');
  const b = await pollRun([res(404, { ok: false, reason: 'No such room.' })]);
  assert.equal(b.goneSeen.length, 1, 'the room\'s own 404 is gone');
  // POST: same rule
  async function postOnce(answer) {
    const goneSeen = [];
    const fetch = async (url, init = {}) => (url.includes('/msg') ? answer : hang(init));
    const conn = connect({ room: 'ABCD', dev: 'phone405', base: 'http://x', WebSocket: null, fetch, onGone: (r) => goneSeen.push(r) });
    const r = await conn.send({ t: 'claim', co: 'nike' });
    conn.close();
    return { r, goneSeen };
  }
  const c = await postOnce(res(404, { ok: false, reason: 'Not found.' }));
  assert.equal(c.r.ok, false);
  assert.deepEqual(c.goneSeen, [], 'a POST with another 404 is not gone');
  const d = await postOnce(res(404, { ok: false, reason: 'No such room.' }));
  assert.equal(d.goneSeen.length, 1, 'a POST with the room\'s own 404 is gone');
});
