import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ServerError, TalkServer } from '../src/api.ts';
import { endedText, parseStageMessage, roleOf, sendWithRetry, split, talkIdFrom, topicOf } from '../src/stage.ts';

type Call = { url: string; credentials: string; body: unknown };

function server(status: number, answer: unknown) {
  const calls: Call[] = [];
  const api = new TalkServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, credentials: init.credentials, body: JSON.parse(init.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => answer };
  });
  return { api, calls };
}

const ID = 'k7mq2dxp4a-AbC_dEf-1234';

test('the name, then tokens with or without an invitation, all with the cookie', async () => {
  const { api, calls } = server(200, { ok: true, token: 'tok', role: 'listener' });
  await api.enterName('Ada');
  assert.deepEqual(await api.token(ID, null), { token: 'tok', role: 'listener' });
  await api.token(ID, 'signed-invite');
  assert.deepEqual(
    calls.map((c) => [c.url, c.credentials, c.body]),
    [
      ['http://127.0.0.1:3000/api/listener', 'include', { name: 'Ada' }],
      [`http://127.0.0.1:3000/api/talks/${ID}/token`, 'include', { invite: null }],
      [`http://127.0.0.1:3000/api/talks/${ID}/token`, 'include', { invite: 'signed-invite' }],
    ],
  );
});

test('the role from the server: speaker only when it says so', async () => {
  assert.equal((await server(200, { token: 't', role: 'speaker' }).api.token(ID, 'x')).role, 'speaker');
  assert.equal((await server(200, { token: 't', role: 'admin' }).api.token(ID, null)).role, 'listener');
});

test('refusals carry the server message', async () => {
  await assert.rejects(server(401, { error: 'enter a name first' }).api.token(ID, null), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 401);
    return true;
  });
  await assert.rejects(server(400, { error: 'enter a name' }).api.enterName(''), /enter a name/);
});

test('roles and the topic from metadata', () => {
  assert.equal(roleOf('{"role":"host","topic":"Jazz"}'), 'host');
  assert.equal(roleOf('{"role":"speaker"}'), 'speaker');
  assert.equal(roleOf('{"role":"listener"}'), 'listener');
  assert.equal(roleOf('nonsense'), 'listener');
  assert.equal(roleOf(undefined), 'listener');
  assert.equal(topicOf('{"role":"host","topic":"Jazz"}'), 'Jazz');
  assert.equal(topicOf(undefined), '');
});

test('the stage and the audience', () => {
  const people = [{ metadata: '{"role":"host"}' }, { metadata: '{"role":"listener"}' }, { metadata: '{"role":"speaker"}' }];
  const { stage, audience } = split(people);
  assert.equal(stage.length, 2);
  assert.equal(audience.length, 1);
});

test('stage messages from the server', () => {
  assert.deepEqual(parseStageMessage('{"type":"invite","invite":"abc"}'), { type: 'invite', invite: 'abc' });
  assert.deepEqual(parseStageMessage('{"type":"audience"}'), { type: 'audience' });
  assert.equal(parseStageMessage('{"type":"invite"}'), null);
  assert.equal(parseStageMessage('up'), null);
});

test('a send is tried again only while the messages are still opening', async () => {
  let n = 0;
  assert.equal(await sendWithRetry(async () => (++n < 3 ? Promise.reject(Object.assign(new Error('x'), { code: 'not_connected' })) : 'ok'), 6, 1), 'ok');
  assert.equal(n, 3);
  await assert.rejects(sendWithRetry(async () => Promise.reject(Object.assign(new Error('no'), { code: 'forbidden' })), 6, 1), /no/);
});

test('the talk id from an id, the host link or the app link', () => {
  assert.equal(talkIdFrom(ID), ID);
  assert.equal(talkIdFrom(`https://talks.example.com/talk/${ID}?topic=Jazz`), ID);
  assert.equal(talkIdFrom(`audiorooms://talk/${ID}`), ID);
  assert.equal(talkIdFrom('https://talks.example.com/'), null);
});

test('why the talk ended, in words', () => {
  assert.equal(endedText('kicked'), 'The host removed you from this talk.');
  assert.equal(endedText('client_initiated'), 'You left the talk.');
  assert.equal(endedText('room_closed'), 'The talk has ended.');
});
