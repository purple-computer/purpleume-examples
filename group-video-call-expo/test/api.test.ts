import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MEETING_ID, meetingIdFrom, MeetingServer, ServerError } from '../src/api.ts';
import { columns, joinError, pageCount, pageOf } from '../src/layout.ts';

type Call = { url: string; credentials: string; body: unknown };

function server(status: number, answer: unknown) {
  const calls: Call[] = [];
  const api = new MeetingServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, credentials: init.credentials, body: JSON.parse(init.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => answer };
  });
  return { api, calls };
}

const ID = 'k7mq2dxp4a-3f9c0a1b2c3d';

test('create sends the passcode in the body and returns the meeting id', async () => {
  const { api, calls } = server(200, { id: ID, path: `/m/${ID}` });
  assert.equal(await api.create('correct horse battery'), ID);
  assert.deepEqual(calls[0], { url: 'http://127.0.0.1:3000/api/meetings', credentials: 'include', body: { passcode: 'correct horse battery' } });
});

test('join sends the name; token asks the meeting route; both carry the cookie', async () => {
  const { api, calls } = server(200, { token: 'tok' });
  await api.join(ID, 'Ada');
  assert.equal(await api.token(ID), 'tok');
  assert.deepEqual(
    calls.map((c) => [c.url, c.credentials, c.body]),
    [
      [`http://127.0.0.1:3000/api/meetings/${ID}/join`, 'include', { name: 'Ada' }],
      [`http://127.0.0.1:3000/api/meetings/${ID}/token`, 'include', {}],
    ],
  );
});

test('a refusal carries the server message and status', async () => {
  await assert.rejects(server(403, { error: 'wrong passcode' }).api.create('nope'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 403);
    assert.equal(err.message, 'wrong passcode');
    return true;
  });
  await assert.rejects(server(401, { error: 'enter your name first' }).api.token(ID), /enter your name first/);
  await assert.rejects(server(200, {}).api.token(ID), /no token/);
});

test('the link for browsers is the server page of the meeting', () => {
  assert.equal(server(200, {}).api.link(ID), `http://127.0.0.1:3000/m/${ID}`);
});

test('the meeting id from an id, a web link or an app link', () => {
  assert.equal(meetingIdFrom(ID), ID);
  assert.equal(meetingIdFrom(`  https://meet.example.com/m/${ID}  `), ID);
  assert.equal(meetingIdFrom(`groupvideocall://m/${ID}`), ID);
  assert.equal(meetingIdFrom(`https://meet.example.com/m/${ID}?x=1`), ID);
  assert.equal(meetingIdFrom('https://meet.example.com/'), null);
  assert.equal(meetingIdFrom(`${ID}x`), null);
  assert.ok(MEETING_ID.test(ID));
  assert.ok(!MEETING_ID.test('K7MQ2DXP4A-3f9c0a1b2c3d'));
});

test('grid: columns, pages, and the page moves back when people leave', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9, 10].map(columns), [1, 2, 2, 2, 3, 3, 4]);
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(9), 1);
  assert.equal(pageCount(10), 2);
  const people = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual(pageOf(people, 1), { items: [9, 10], page: 1 });
  assert.deepEqual(pageOf(people.slice(0, 5), 1), { items: [0, 1, 2, 3, 4], page: 0 });
});

test('join errors in words', () => {
  assert.equal(joinError('limit_exceeded', 'x'), 'The meeting is full for this plan.');
  assert.equal(joinError('timeout', 'took too long'), 'timeout: took too long');
  assert.equal(joinError(undefined, 'Network request failed'), 'Network request failed');
});
