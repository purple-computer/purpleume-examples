import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ServerError, VISIT_ID, visitIdFrom, VisitServer } from '../src/api.ts';
import { afterPoll, endedText, rttText } from '../src/waiting.ts';

type Call = { url: string; method: string; credentials: string; body?: unknown; signal: boolean };

function server(status: number, answer: unknown) {
  const calls: Call[] = [];
  const api = new VisitServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials, body: init.body ? JSON.parse(init.body) : undefined, signal: !!init.signal });
    return { ok: status >= 200 && status < 300, status, json: async () => answer };
  });
  return { api, calls };
}

const ID = '0123456789abcdef01234567';

test('check-in sends the name; status and token carry the cookie and a time limit', async () => {
  const { api, calls } = server(200, { status: 'waiting', token: 'tok' });
  assert.equal(await api.checkIn(ID, 'Ada'), 'waiting');
  assert.equal(await api.status(ID), 'waiting');
  assert.equal(await api.token(ID), 'tok');
  assert.deepEqual(
    calls.map((c) => [c.url, c.method, c.credentials, c.body, c.signal]),
    [
      [`http://127.0.0.1:3000/api/visits/${ID}/check-in`, 'POST', 'include', { name: 'Ada' }, true],
      [`http://127.0.0.1:3000/api/visits/${ID}/status`, 'GET', 'include', undefined, true],
      [`http://127.0.0.1:3000/api/visits/${ID}/token`, 'POST', 'include', {}, true],
    ],
  );
});

test('no token before Admit: the server says why', async () => {
  await assert.rejects(server(403, { error: 'please wait: the clinician has not admitted you yet' }).api.token(ID), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 403);
    assert.match(err.message, /not admitted/);
    return true;
  });
});

test('the visit id from an id, the clinic link or the app link', () => {
  assert.equal(visitIdFrom(ID), ID);
  assert.equal(visitIdFrom(`https://clinic.example.com/visit/${ID}`), ID);
  assert.equal(visitIdFrom(`telehealth://visit/${ID}`), ID);
  assert.equal(visitIdFrom('https://clinic.example.com/clinic'), null);
  assert.equal(visitIdFrom(`${ID}0`), null);
  assert.ok(VISIT_ID.test(ID));
});

test('the waiting room: admitted, ended, refused, or keep asking', () => {
  assert.deepEqual(afterPoll('admitted'), { kind: 'admitted' });
  assert.deepEqual(afterPoll('ended'), { kind: 'ended', text: 'The visit has ended.' });
  assert.deepEqual(afterPoll('waiting'), { kind: 'wait', problem: '' });
  assert.deepEqual(afterPoll(new ServerError('someone else has checked in for this visit', 409)), { kind: 'ended', text: 'someone else has checked in for this visit' });
  assert.deepEqual(afterPoll(new ServerError('no such visit', 404)), { kind: 'ended', text: 'no such visit' });
  assert.equal(afterPoll(new TypeError('Network request failed')).kind, 'wait');
  assert.equal(afterPoll(new ServerError('bad gateway', 502)).kind, 'wait');
});

test('why the visit ended, and the round trip, in words', () => {
  assert.equal(endedText('room_closed'), 'The visit has ended.');
  assert.equal(endedText('client_initiated'), 'You left the visit.');
  assert.equal(endedText('reconnect_failed'), 'The connection ended: reconnect_failed.');
  assert.equal(rttText(41.6), 'Round trip: 42 ms.');
  assert.match(rttText(420), /slow/);
  assert.match(rttText(null), /network-test/);
});
