import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MeetingServer, meetingIdFrom, ServerError } from '../src/api.ts';
import { columns, pageCount, pageOf, qualityColour, stageFor, toggleSpotlight } from '../src/layout.ts';
import { describeError, describeLeft } from '../src/words.ts';

type Call = { url: string; method: string; credentials: string; body?: string; contentType?: string };

function server(status: number, body: unknown) {
  const calls: Call[] = [];
  const api = new MeetingServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials, body: init.body, contentType: init.headers['content-type'] });
    return { ok: status >= 200 && status < 300, status, json: async () => (body === undefined ? Promise.reject(new Error('no body')) : body) };
  });
  return { api, calls };
}

const ID = 'k7mq2dxp4a-3f9c0a1b2c3d';

test('meeting id: the id, a meeting link, spaces and capitals', () => {
  assert.equal(meetingIdFrom(ID), ID);
  assert.equal(meetingIdFrom(`  ${ID.toUpperCase()} `), ID);
  assert.equal(meetingIdFrom(`https://meet.example.com/m/${ID}`), ID);
  assert.equal(meetingIdFrom(`http://localhost:3000/m/${ID}?x=1`), ID);
});

test('meeting id: anything else is not one', () => {
  assert.equal(meetingIdFrom(''), null);
  assert.equal(meetingIdFrom('hello'), null);
  assert.equal(meetingIdFrom('k7mq2dxp4a-3f9c0a1b2c3'), null);
  // 0, 1, l and o are not in the server's alphabet.
  assert.equal(meetingIdFrom('k7mq2dxp4o-3f9c0a1b2c3d'), null);
  assert.equal(meetingIdFrom(`https://x/m/${ID}/../other`), ID);
});

test('every request is a POST that carries the cookie', async () => {
  const { api, calls } = server(200, { id: ID, token: 'tok' });
  await api.createMeeting('passcode-of-twelve');
  await api.join(ID, 'Ana');
  await api.token(ID);
  assert.deepEqual(
    calls.map((c) => [c.url, c.method, c.credentials]),
    [
      ['http://127.0.0.1:3000/api/meetings', 'POST', 'include'],
      [`http://127.0.0.1:3000/api/meetings/${ID}/join`, 'POST', 'include'],
      [`http://127.0.0.1:3000/api/meetings/${ID}/token`, 'POST', 'include'],
    ],
  );
  assert.deepEqual(JSON.parse(calls[0].body!), { passcode: 'passcode-of-twelve' });
  assert.deepEqual(JSON.parse(calls[1].body!), { name: 'Ana' });
  assert.equal(calls[1].contentType, 'application/json');
  // The token request sends nothing: the cookie says who and which meeting.
  assert.equal(calls[2].body, undefined);
});

test('join: a 204 without a body is a success', async () => {
  await server(204, undefined).api.join(ID, 'Ana');
});

test('the server errors come through with their words', async () => {
  await assert.rejects(server(403, { error: 'wrong passcode' }).api.createMeeting('x'), /wrong passcode/);
  await assert.rejects(server(404, { error: 'no such meeting' }).api.join(ID, 'Ana'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 404);
    return true;
  });
  await assert.rejects(server(401, { error: 'enter your name first' }).api.token(ID), /enter your name first/);
  await assert.rejects(server(500, null).api.token(ID), /answered 500/);
});

test('an unreachable server says where it looked', async () => {
  const api = new MeetingServer('http://127.0.0.1:3000', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(api.token(ID), /Cannot reach the meeting server at http:\/\/127\.0\.0\.1:3000/);
});

test('grid: columns and pages', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9, 10].map(columns), [1, 2, 2, 2, 3, 3, 4]);
  assert.equal(columns(0), 1);
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(9), 1);
  assert.equal(pageCount(10), 2);
  const people = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual(pageOf(people, 1), { items: [9, 10], page: 1 });
  // People left: page 3 no longer exists, so the last page shows.
  assert.deepEqual(pageOf(people.slice(0, 5), 3), { items: [0, 1, 2, 3, 4], page: 0 });
});

test('stage: a shared screen first, then the spotlight, else the grid', () => {
  const people = [
    { identity: 'me', sharing: false },
    { identity: 'b', sharing: false },
    { identity: 'c', sharing: true },
  ];
  assert.deepEqual(stageFor(people, 'b'), { kind: 'screen', identity: 'c' });
  const noScreen = people.map((p) => ({ ...p, sharing: false }));
  assert.deepEqual(stageFor(noScreen, 'b'), { kind: 'spotlight', identity: 'b' });
  assert.equal(stageFor(noScreen, null), null);
  // The spotlighted person left.
  assert.equal(stageFor(noScreen, 'gone'), null);
  assert.equal(toggleSpotlight(null, 'b'), 'b');
  assert.equal(toggleSpotlight('b', 'b'), null);
  assert.equal(toggleSpotlight('b', 'c'), 'c');
});

test('connection dot colours', () => {
  assert.equal(qualityColour('excellent'), qualityColour('good'));
  assert.notEqual(qualityColour('poor'), qualityColour('good'));
  assert.notEqual(qualityColour('lost'), qualityColour('poor'));
});

test('words: errors and the end of a meeting', () => {
  assert.match(describeError({ code: 'limit_exceeded', message: 'x' }), /full for the plan/);
  assert.match(describeError({ code: 'limit_exceeded', reason: 'spending_limit', message: 'x' }), /spending limit/);
  assert.match(describeError({ code: 'device_permission_denied', message: 'x' }), /system settings/);
  assert.equal(describeError({ code: 'timeout', message: 'took too long' }), 'timeout: took too long');
  assert.equal(describeError(new ServerError('no such meeting', 404)), 'no such meeting');
  assert.equal(describeLeft('client_initiated'), 'You left the meeting.');
  assert.equal(describeLeft('kicked'), 'You were removed from the meeting.');
  assert.match(describeLeft('kicked', 'spending_limit'), /spending limit/);
  assert.equal(describeLeft('idle_timeout'), 'The meeting ended: idle_timeout.');
});
