import { test } from 'node:test';
import assert from 'node:assert/strict';

// The Redis store against a fake Upstash REST endpoint that keeps one hash.
process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.test';
process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';
const hash = new Map();
const seen = [];
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://redis.example.test');
  assert.equal(init.headers.authorization, 'Bearer test-token');
  const [cmd, key, ...args] = JSON.parse(init.body);
  seen.push(cmd);
  assert.equal(key, 'bans');
  let result;
  if (cmd === 'HSET') { hash.set(args[0], args[1]); result = 1; }
  else if (cmd === 'HDEL') { for (const f of args) hash.delete(f); result = args.length; }
  else if (cmd === 'HMGET') result = args.map((f) => hash.get(f) ?? null);
  else if (cmd === 'HGETALL') result = [...hash].flat();
  else return Response.json({ error: `unknown ${cmd}` }, { status: 400 });
  return Response.json({ result });
};

const { activeBan, addBan, liftBan, listBans, ALL_ROOMS } = await import('../lib/bans.js');

test('bans go to one Redis hash and come back', async () => {
  const now = Date.now();
  await addBan('lobby', 'user-a', { until: now + 60_000, everywhere: false, reason: 'r', by: 'h', at: now });
  await addBan(ALL_ROOMS, 'user-b', { until: now + 60_000, everywhere: true, reason: '', by: 'h', at: now + 1 });
  await addBan('lobby', 'user-c', { until: now - 1, everywhere: false, reason: '', by: 'h', at: now });
  assert.ok(await activeBan('lobby', 'user-a'));
  assert.ok(await activeBan('anywhere', 'user-b'));
  assert.equal(await activeBan('lobby', 'user-c'), null);

  const list = await listBans('lobby');
  assert.deepEqual(list.map((b) => b.identity), ['user-b', 'user-a']);
  assert.ok(!hash.has('lobby|user-c'), 'the expired ban was deleted');

  await liftBan('lobby', 'user-a');
  assert.equal(await activeBan('lobby', 'user-a'), null);
  assert.deepEqual(new Set(seen), new Set(['HSET', 'HMGET', 'HGETALL', 'HDEL']));
});
