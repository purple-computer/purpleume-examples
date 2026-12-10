import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkJoin, describe, endedText, otherFacing } from '../src/lib/describe.js';
import { defaultServerUrl, requestToken, tokenServerUrl } from '../src/lib/token.js';

test('the token server on your computer: 10.0.2.2 from the Android emulator, localhost elsewhere', () => {
  assert.equal(defaultServerUrl('android'), 'http://10.0.2.2:3001');
  assert.equal(defaultServerUrl('ios'), 'http://localhost:3001');
  assert.equal(defaultServerUrl('web'), 'http://localhost:3001');
  assert.equal(tokenServerUrl('', 'android'), 'http://10.0.2.2:3001');
  assert.equal(tokenServerUrl(undefined, 'web'), 'http://localhost:3001');
  assert.equal(tokenServerUrl(' https://tokens.example.com/ ', 'android'), 'https://tokens.example.com');
});

test('requestToken posts the passcode as a Bearer token and returns the token and identity', async () => {
  let sent;
  const post = async (url, headers, body) => {
    sent = { url, headers, body };
    return { status: 200, data: { token: 't', identity: 'app-0123456789abcdef' } };
  };
  const got = await requestToken({ serverUrl: 'http://10.0.2.2:3001', passcode: 'pass phrase 12', room: 'team', name: 'Ada' }, post);
  assert.deepEqual(got, { token: 't', identity: 'app-0123456789abcdef' });
  assert.equal(sent.url, 'http://10.0.2.2:3001/api/token');
  assert.equal(sent.headers.authorization, 'Bearer pass phrase 12');
  assert.deepEqual(sent.body, { room: 'team', name: 'Ada' });
});

test('a fresh token asks for the same identity', async () => {
  let body;
  const post = async (_u, _h, b) => ((body = b), { status: 200, data: '{"token":"t2","identity":"app-0123456789abcdef"}' });
  const got = await requestToken({ serverUrl: 'http://x', passcode: 'p', room: 'team', name: 'Ada', identity: 'app-0123456789abcdef' }, post);
  assert.equal(body.identity, 'app-0123456789abcdef');
  assert.equal(got.token, 't2'); // a JSON string from the native HTTP is parsed too
});

test('the server error, a network failure and an answer without a token become readable errors', async () => {
  const req = { serverUrl: 'http://10.0.2.2:3001', passcode: 'x', room: 'team', name: 'Ada' };
  await assert.rejects(requestToken(req, async () => ({ status: 401, data: { error: 'wrong passcode' } })), /wrong passcode/);
  await assert.rejects(requestToken(req, async () => ({ status: 502, data: 'Bad Gateway' })), /answered 502/);
  await assert.rejects(requestToken(req, async () => { throw new Error('Failed to connect'); }), /at http:\/\/10\.0\.2\.2:3001 did not answer/);
  await assert.rejects(requestToken(req, async () => ({ status: 200, data: {} })), /sent no token/);
});

test('the join form is checked before anything is sent', () => {
  assert.equal(checkJoin({ name: 'Ada', room: 'team', passcode: 'p' }), '');
  assert.match(checkJoin({ name: ' ', room: 'team', passcode: 'p' }), /name/);
  assert.match(checkJoin({ name: 'Ada', room: 'a b', passcode: 'p' }), /Room/);
  assert.match(checkJoin({ name: 'Ada', room: 'x'.repeat(65), passcode: 'p' }), /Room/);
  assert.match(checkJoin({ name: 'Ada', room: 'team', passcode: '' }), /passcode/);
});

test('errors and endings in words', () => {
  assert.match(describe({ code: 'device_permission_denied', message: 'x' }), /system settings/);
  assert.equal(describe({ code: 'room_full_x', message: 'no' }), 'room_full_x: no');
  assert.equal(describe(new Error('wrong passcode')), 'wrong passcode');
  assert.equal(endedText('client_initiated'), 'You left the call.');
  assert.equal(endedText('kicked'), 'You were removed from the call.');
  assert.equal(endedText('something'), 'The call ended: something.');
});

test('flip switches between the front and the back camera', () => {
  assert.equal(otherFacing('user'), 'environment');
  assert.equal(otherFacing('environment'), 'user');
});
