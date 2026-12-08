import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DONE_SECONDS, PROCESSING_SECONDS, RedisProcessed } from '../lib/processed.js';

// A fake Upstash REST endpoint with SET (NX, EX), GET and DEL.
const kv = new Map();
const commands = [];
globalThis.fetch = async (url, init) => {
  assert.equal(init.headers.authorization, 'Bearer test-token');
  const [cmd, key, ...args] = JSON.parse(init.body);
  commands.push([cmd, key, ...args]);
  let result = null;
  if (cmd === 'SET') {
    if (args.includes('NX') && kv.has(key)) result = null;
    else { kv.set(key, args[0]); result = 'OK'; }
  } else if (cmd === 'GET') result = kv.get(key) ?? null;
  else if (cmd === 'DEL') result = kv.delete(key) ? 1 : 0;
  return Response.json({ result });
};

test('claim is one SET NX with an expiry; done and release', async () => {
  const store = new RedisProcessed('https://redis.example.test', 'test-token');
  assert.equal(await store.claim('evt_1'), 'claimed');
  assert.deepEqual(commands[0], ['SET', 'webhook-event:evt_1', 'processing', 'NX', 'EX', PROCESSING_SECONDS]);
  assert.equal(await store.claim('evt_1'), 'processing');
  await store.done('evt_1');
  assert.deepEqual(commands.at(-1), ['SET', 'webhook-event:evt_1', 'done', 'EX', DONE_SECONDS]);
  assert.equal(await store.claim('evt_1'), 'done');

  assert.equal(await store.claim('evt_2'), 'claimed');
  await store.release('evt_2');
  assert.equal(await store.claim('evt_2'), 'claimed');
});
