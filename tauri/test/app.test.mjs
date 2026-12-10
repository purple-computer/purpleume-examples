import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkJoin, describe, endedText } from '../src/lib/describe.js';
import { requestToken } from '../src/lib/token.js';

function fakeFetch(status, body, seen = {}) {
  return async (url, init) => {
    Object.assign(seen, { url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
}

test('requestToken posts the passcode as a Bearer token and returns the token and identity', async () => {
  const seen = {};
  const got = await requestToken(
    { serverUrl: 'http://127.0.0.1:3001', passcode: 'pass phrase 12', room: 'team', name: 'Ada' },
    fakeFetch(200, { token: 't', identity: 'desk-0123456789abcdef' }, seen),
  );
  assert.deepEqual(got, { token: 't', identity: 'desk-0123456789abcdef' });
  assert.equal(seen.url, 'http://127.0.0.1:3001/api/token');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers.authorization, 'Bearer pass phrase 12');
  assert.deepEqual(JSON.parse(seen.init.body), { room: 'team', name: 'Ada' });
});

test('a fresh token asks for the same identity', async () => {
  const seen = {};
  await requestToken({ serverUrl: 'http://x', passcode: 'p', room: 'team', name: 'Ada', identity: 'desk-0123456789abcdef' }, fakeFetch(200, { token: 't', identity: 'desk-0123456789abcdef' }, seen));
  assert.equal(JSON.parse(seen.init.body).identity, 'desk-0123456789abcdef');
});

test('the server error, a network failure and an answer without a token become readable errors', async () => {
  const req = { serverUrl: 'http://127.0.0.1:3001', passcode: 'x', room: 'team', name: 'Ada' };
  await assert.rejects(requestToken(req, fakeFetch(401, { error: 'wrong passcode' })), /wrong passcode/);
  await assert.rejects(requestToken(req, fakeFetch(502, 'Bad Gateway')), /answered 502/);
  await assert.rejects(requestToken(req, async () => { throw new TypeError('Failed to fetch'); }), /at http:\/\/127\.0\.0\.1:3001 did not answer/);
  await assert.rejects(requestToken(req, fakeFetch(200, {})), /sent no token/);
});

test('the join form is checked before anything is sent', () => {
  assert.equal(checkJoin({ name: 'Ada', room: 'team', passcode: 'p' }), '');
  assert.match(checkJoin({ name: '', room: 'team', passcode: 'p' }), /name/);
  assert.match(checkJoin({ name: 'Ada', room: '../x', passcode: 'p' }), /Room/);
  assert.match(checkJoin({ name: 'Ada', room: 'team', passcode: '' }), /passcode/);
});

test('errors and endings in words', () => {
  assert.match(describe({ code: 'device_permission_denied', message: 'x' }), /privacy settings/);
  assert.equal(describe({ code: 'some_code', message: 'no' }), 'some_code: no');
  assert.equal(describe(new Error('wrong passcode')), 'wrong passcode');
  assert.equal(endedText('client_initiated'), 'You left the call.');
  assert.equal(endedText('room_closed'), 'The call was closed.');
});
