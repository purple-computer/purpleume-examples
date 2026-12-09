import { test } from 'node:test';
import assert from 'node:assert/strict';

// The Upstash path of lib/store.js, against a fake of its REST API: each
// request is one Redis command as a JSON array.
process.env.UPSTASH_REDIS_REST_URL = 'https://fake-upstash.example';
process.env.UPSTASH_REDIS_REST_TOKEN = 'fake-token';
const db = new Map();
const commands = [];
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://fake-upstash.example');
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fake-token');
  const [cmd, key, ...args] = JSON.parse(init.body);
  commands.push(cmd);
  let result = null;
  if (cmd === 'SET') db.set(key, args[0]), (result = 'OK');
  else if (cmd === 'GET') result = db.get(key) ?? null;
  else if (cmd === 'SADD') db.set(key, new Set([...(db.get(key) ?? []), ...args])), (result = 1);
  else if (cmd === 'SMEMBERS') result = [...(db.get(key) ?? [])];
  else if (cmd === 'EXPIRE') result = 1;
  return Response.json({ result });
};

const { getInvite, invitesOfRoom, saveInvite, updateInvite } = await import('../lib/store.js');

test('invites are kept in Redis, by id and by room, with an expiry', async () => {
  await saveInvite({ id: 'a', room: 'r1', createdAt: '2026-12-09T00:00:01Z' });
  await saveInvite({ id: 'b', room: 'r1', createdAt: '2026-12-09T00:00:00Z' });
  await saveInvite({ id: 'c', room: 'r2', createdAt: '2026-12-09T00:00:00Z' });
  assert.deepEqual((await invitesOfRoom('r1')).map((i) => i.id), ['b', 'a']);
  assert.equal((await updateInvite('a', { revokedAt: 'now' })).revokedAt, 'now');
  assert.equal((await getInvite('a')).revokedAt, 'now');
  assert.equal(await getInvite('nope'), null);
  assert.equal(await updateInvite('nope', {}), null);
  assert.ok(commands.includes('EXPIRE'));
});
