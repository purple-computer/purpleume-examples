import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signWebhook } from '@purpleume/server';

import { itemOf, makeHandler } from '../src/webhook.mjs';

const SECRET = 'whsec_test_aws_lambda';

function body(id = 'evt_1', type = 'participant.joined') {
  return JSON.stringify({
    id,
    type,
    created: Math.floor(Date.now() / 1000),
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    data: { room: { name: 'standup', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'user-42', name: 'Aiko' } },
  });
}

/** A delivery as API Gateway passes it to the function: lowercase headers, body as text or base64. */
function delivery(text, { secret = SECRET, base64 = false } = {}) {
  return {
    headers: { 'content-type': 'application/json', 'purpleume-signature': signWebhook(text, secret, new Date()) },
    body: base64 ? Buffer.from(text).toString('base64') : text,
    isBase64Encoded: base64,
  };
}

/** A stand-in for the DynamoDB table: a conditional write on the id. */
function table() {
  const items = new Map();
  return {
    items,
    put: async (item) => {
      if (items.has(item.id.S)) return false;
      items.set(item.id.S, item);
      return true;
    },
  };
}

const handlerWith = (t) => makeHandler({ webhookSecret: async () => SECRET, put: t.put });

test('a signed delivery is stored with its id as the key', async () => {
  const t = table();
  const res = await handlerWith(t)(delivery(body()));
  assert.equal(res.statusCode, 202);
  const item = t.items.get('evt_1');
  assert.equal(item.type.S, 'participant.joined');
  assert.equal(item.room.S, 'standup');
  assert.equal(item.identity.S, 'user-42');
  assert.ok(Number(item.expiresAt.N) > Date.now() / 1000);
});

test('a repeated delivery is answered 2xx and stored once', async () => {
  const t = table();
  const h = handlerWith(t);
  assert.equal((await h(delivery(body()))).statusCode, 202);
  const again = await h(delivery(body()));
  assert.equal(again.statusCode, 200);
  assert.equal(t.items.size, 1);
});

test('a base64 body is verified on the original bytes', async () => {
  const t = table();
  const text = body('evt_b64').replace('Aiko', 'Aikō'); // a non-ASCII byte
  assert.equal((await handlerWith(t)(delivery(text, { base64: true }))).statusCode, 202);
});

test('another secret, a changed body or no header is 400 and nothing is stored', async () => {
  const t = table();
  const h = handlerWith(t);
  assert.equal((await h(delivery(body(), { secret: 'whsec_other' }))).statusCode, 400);
  const changed = delivery(body());
  changed.body = changed.body.replace('Aiko', 'Mallory');
  assert.equal((await h(changed)).statusCode, 400);
  // Parsed and written again: other bytes, the signature no longer matches.
  const reencoded = delivery(body());
  reencoded.body = JSON.stringify(JSON.parse(reencoded.body), null, 2);
  assert.equal((await h(reencoded)).statusCode, 400);
  assert.equal((await h({ headers: {}, body: body() })).statusCode, 400);
  assert.equal(t.items.size, 0);
});

test('unknown event types are stored and accepted', async () => {
  const t = table();
  assert.equal((await handlerWith(t)(delivery(body('evt_new', 'something.new')))).statusCode, 202);
  assert.ok(t.items.has('evt_new'));
});

test('without the secret the answer is 500, so purpleUMe retries', async () => {
  const h = makeHandler({
    webhookSecret: async () => {
      throw new Error('no secret');
    },
    put: table().put,
  });
  assert.equal((await h(delivery(body()))).statusCode, 500);
});

test('itemOf keeps the raw body and leaves out what the event does not have', () => {
  const raw = Buffer.from('{"id":"evt_t","type":"webhook.test"}');
  const item = itemOf({ id: 'evt_t', type: 'webhook.test', created: 5, data: { message: 'hi' } }, raw, 100);
  assert.equal(item.body.S, raw.toString());
  assert.equal(item.created.N, '5');
  assert.equal(item.room, undefined);
});
