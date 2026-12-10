import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiError } from '@purpleume/server';

import { handleMute } from '../lib/mute.js';

const env = {
  PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`,
  CALL_PASSCODE: 'correct horse battery',
  HOST_PASSCODE: 'host staple battery',
};

/** Records the REST calls instead of making them. */
function fakeRest(fail) {
  const calls = [];
  return {
    calls,
    participants: {
      async mute(room, identity, req) {
        if (fail) throw fail;
        calls.push({ room, identity, ...req });
      },
    },
  };
}

function request(body, passcode = env.HOST_PASSCODE) {
  return new Request('http://localhost/api/mute', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${passcode}` },
    body: JSON.stringify(body),
  });
}

const body = { room: 'demo', identity: 'user-0123456789abcdef', source: 'microphone', muted: true };

test('a host mutes one source of one participant', async () => {
  const rest = fakeRest();
  const res = await handleMute(request(body), env, rest);
  assert.equal(res.status, 204);
  assert.deepEqual(rest.calls, [{ room: 'demo', identity: 'user-0123456789abcdef', muted: true, sources: ['microphone'] }]);
});

test('and lifts it with muted: false', async () => {
  const rest = fakeRest();
  await handleMute(request({ ...body, source: 'camera', muted: false }), env, rest);
  assert.deepEqual(rest.calls[0], { room: 'demo', identity: 'user-0123456789abcdef', muted: false, sources: ['camera'] });
});

test('a guest or a wrong passcode cannot mute', async () => {
  const rest = fakeRest();
  assert.equal((await handleMute(request(body, env.CALL_PASSCODE), env, rest)).status, 403);
  assert.equal((await handleMute(request(body, 'not the passcode'), env, rest)).status, 403);
  assert.equal(rest.calls.length, 0);
});

test('bad bodies and hosts as targets: 400', async () => {
  const rest = fakeRest();
  for (const b of [
    { ...body, source: 'screen' },
    { ...body, muted: 'yes' },
    { ...body, identity: 'admin' },
    { ...body, room: '../x' },
    { ...body, identity: 'host-0123456789abcdef' },
  ]) {
    assert.equal((await handleMute(request(b), env, rest)).status, 400, JSON.stringify(b));
  }
  assert.equal(rest.calls.length, 0);
});

test('someone who is not in the room: 404', async () => {
  const rest = fakeRest(new ApiError({ status: 404, code: 'not_found', message: 'participant not found' }));
  assert.equal((await handleMute(request(body), env, rest)).status, 404);
});
