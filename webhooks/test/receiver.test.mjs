// Sends locally signed deliveries to the receiver: npm test
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { signWebhook } from '@purpleume/server';
import { catchUp } from '../catch-up.mjs';
import { createReceiver } from '../receiver.mjs';
import { openSeenEvents } from '../seen-events.mjs';

const SECRET = 'whsec_test_only';
const handled = [];
let server, url, dir, seenEvents;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'webhooks-test-'));
  seenEvents = await openSeenEvents(join(dir, 'seen.jsonl'));
  const receiver = createReceiver({ secret: SECRET, seenEvents, handleEvent: async (e, via) => handled.push([e.id, via]) });
  server = createServer(receiver);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}/webhook`;
});
after(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

let n = 0;
function event(type, data = {}) {
  n++;
  return { id: `evt_test${n}`, type, created: Math.floor(Date.now() / 1000), region: null, project: 'prj_test', apiVersion: '2026-11-01', data };
}

async function deliver(evt, { secret = SECRET, at = new Date(), body = JSON.stringify(evt) } = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'purpleume-signature': signWebhook(body, secret, at), 'purpleume-event-id': evt.id },
    body,
  });
  return res.status;
}

test('a correctly signed delivery is handled', async () => {
  const evt = event('webhook.test', { message: 'hello' });
  assert.equal(await deliver(evt), 204);
  assert.deepEqual(handled.at(-1), [evt.id, 'webhook']);
});

test('a wrong secret is rejected', async () => {
  const evt = event('webhook.test', { message: 'hello' });
  assert.equal(await deliver(evt, { secret: 'whsec_someone_else' }), 400);
  assert.ok(!handled.some(([id]) => id === evt.id));
});

test('a signature older than 5 minutes is rejected', async () => {
  const evt = event('webhook.test', { message: 'hello' });
  assert.equal(await deliver(evt, { at: new Date(Date.now() - 10 * 60 * 1000) }), 400);
  assert.ok(!handled.some(([id]) => id === evt.id));
});

test('a body changed after signing is rejected', async () => {
  const evt = event('webhook.test', { message: 'hello' });
  const signed = JSON.stringify(evt);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'purpleume-signature': signWebhook(signed, SECRET, new Date()) },
    body: JSON.stringify(evt, null, 2), // same JSON, other bytes
  });
  assert.equal(res.status, 400);
});

test('a missing signature is rejected', async () => {
  const res = await fetch(url, { method: 'POST', body: JSON.stringify(event('webhook.test', { message: 'x' })) });
  assert.equal(res.status, 400);
});

test('a repeated delivery is answered 2xx and handled once', async () => {
  const evt = event('participant.joined', { room: { name: 'r', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'u1' } });
  assert.equal(await deliver(evt), 204);
  assert.equal(await deliver(evt), 204);
  assert.equal(handled.filter(([id]) => id === evt.id).length, 1);
});

test('two copies arriving at the same time are handled once', async () => {
  const evt = event('participant.joined', { room: { name: 'r', sid: 'rm_1' }, participant: { sid: 'pa_2', identity: 'u2' } });
  const statuses = await Promise.all([deliver(evt), deliver(evt), deliver(evt)]);
  assert.deepEqual(statuses, [204, 204, 204]);
  assert.equal(handled.filter(([id]) => id === evt.id).length, 1);
});

test('an unknown event type is accepted', async () => {
  const evt = event('something.new', { anything: true });
  assert.equal(await deliver(evt), 204);
  assert.deepEqual(handled.at(-1), [evt.id, 'webhook']);
});

test('the store survives a restart', async () => {
  const reopened = await openSeenEvents(join(dir, 'seen.jsonl'));
  const evt = { id: handled[0][0], created: Math.floor(Date.now() / 1000) };
  assert.equal(await reopened.handleOnce(evt, () => assert.fail('handled twice')), false);
});

test('catch-up handles only the events not delivered before', async () => {
  const delivered = event('room.started', { room: { name: 'r', sid: 'rm_2' } });
  await deliver(delivered);
  const missed = event('room.finished', { room: { name: 'r', sid: 'rm_2' }, usage: { participantMinutes: 3 } });
  // A stand-in for PurpleumeClient that lists both events.
  const client = { events: { async *listAll() { yield delivered; yield missed; } } };
  const result = await catchUp({ client, seenEvents, handle: async (e, via) => handled.push([e.id, via]) });
  assert.equal(result.listed, 2);
  assert.equal(result.handled, 1);
  assert.deepEqual(handled.at(-1), [missed.id, 'catch-up']);
});
