import { cookieOf, params, request } from './helpers';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { kv, MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { addMember, addSession, getSession } from '../lib/salon';
import { GET as memberLink } from '../app/m/[code]/route';
import { POST as token } from '../app/api/sessions/[id]/token/route';
import { POST as signIn } from '../app/api/host/sign-in/route';
import { POST as endMembership } from '../app/api/host/members/[id]/end/route';
import { POST as stage } from '../app/api/host/sessions/[id]/stage/route';
import { POST as remove } from '../app/api/host/sessions/[id]/remove/route';
import { POST as hostToken } from '../app/api/host/sessions/[id]/token/route';
import { GET as members } from '../app/api/host/members/route';

process.env.HOST_PASSCODE = 'host passcode for tests';
const MIN = 60_000;

let calls: string[] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  calls = [];
  setRest({
    rooms: { sendMessage: async (room: string, m: { topic: string; payload: string; to: string[] }) => void calls.push(`message ${room} ${m.topic} ${m.payload} ${m.to}`) },
    participants: { remove: async (room: string, identity: string, p: { ban?: boolean }) => void calls.push(`remove ${room} ${identity} ban=${p.ban}`) },
  } as unknown as Rest);
});

async function host(): Promise<string> {
  const res = await signIn(request('/x', [], { passcode: 'host passcode for tests' }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function member(name = 'Ana') {
  const m = await addMember(kv(), name, Date.now());
  const res = await memberLink(request(`/m/${m.code}`), params({ code: m.code }));
  assert.equal(res.status, 303);
  return { m, cookie: cookieOf(res) };
}
const claims = async (res: Response) => decodeToken((await res.json()).token).claims;

test('the doors open ten minutes before the start; members watch, and a ban or an ended membership gets no token', async () => {
  const { m, cookie } = await member();
  const now = Date.now();
  const soon = await addSession(kv(), 'Q&A', now + 5 * MIN, 60);
  const later = await addSession(kv(), 'Later', now + 30 * MIN, 60);
  const past = await addSession(kv(), 'Past', now - 90 * MIN, 60);
  assert.equal((await token(request('/x', [], {}), params({ id: soon.id }))).status, 401);
  assert.equal((await token(request('/x', [cookie], {}), params({ id: later.id }))).status, 409);
  assert.equal((await token(request('/x', [cookie], {}), params({ id: past.id }))).status, 409);

  const c = await claims(await token(request('/x', [cookie], {}), params({ id: soon.id })));
  assert.equal(c.room, `salon-${soon.id}`);
  assert.equal(c.sub, m.id);
  assert.equal(c.name, 'Ana');
  assert.equal(c.exp - c.iat, 300);
  assert.deepEqual(c.grants, { publish: false, subscribe: true, message: true });

  const h = await host();
  assert.equal((await remove(request('/x', [h], { member: m.id }), params({ id: soon.id }))).status, 200);
  assert.deepEqual(calls, [`remove salon-${soon.id} ${m.id} ban=true`]);
  assert.equal((await token(request('/x', [cookie], {}), params({ id: soon.id }))).status, 403);

  const other = await addSession(kv(), 'Other', now, 60);
  assert.equal((await token(request('/x', [cookie], {}), params({ id: other.id }))).status, 200);
  calls = [];
  assert.equal((await endMembership(request('/x', [h], {}), params({ id: m.id }))).status, 200);
  // Out of the sessions open now only.
  assert.deepEqual(calls.sort(), [`remove salon-${other.id} ${m.id} ban=false`, `remove salon-${soon.id} ${m.id} ban=false`].sort());
  assert.equal((await token(request('/x', [cookie], {}), params({ id: other.id }))).status, 403);
});

test('Bring on gives the camera and microphone from the next token, and tells the member page to reconnect', async () => {
  const { m, cookie } = await member();
  const s = await addSession(kv(), 'Q&A', Date.now(), 60);
  const h = await host();
  assert.equal((await stage(request('/x', [h], { member: m.id, on: true }), params({ id: s.id }))).status, 200);
  assert.deepEqual(calls, [`message salon-${s.id} stage {"on":true} ${m.id}`]);
  assert.deepEqual((await claims(await token(request('/x', [cookie], {}), params({ id: s.id })))).grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  await stage(request('/x', [h], { member: m.id, on: false }), params({ id: s.id }));
  assert.deepEqual((await getSession(kv(), s.id))!.speakers, []);
  assert.deepEqual((await claims(await token(request('/x', [cookie], {}), params({ id: s.id })))).grants, { publish: false, subscribe: true, message: true });

  // The room is not open yet: not_found from the message is fine.
  setRest({ rooms: { sendMessage: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.equal((await stage(request('/x', [h], { member: m.id, on: true }), params({ id: s.id }))).status, 200);
});

test('host routes need the host cookie; member links must be valid', async () => {
  const { m, cookie } = await member();
  const s = await addSession(kv(), 'Q&A', Date.now(), 60);
  assert.equal((await hostToken(request('/x', [cookie], {}), params({ id: s.id }))).status, 401);
  assert.equal((await stage(request('/x', [cookie], { member: m.id, on: true }), params({ id: s.id }))).status, 401);
  assert.equal((await remove(request('/x', [cookie], { member: m.id }), params({ id: s.id }))).status, 401);
  assert.equal((await members(request('/x', [cookie]))).status, 401);
  const forged = `salon-host=${Buffer.from(JSON.stringify({ role: 'host', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await hostToken(request('/x', [forged], {}), params({ id: s.id }))).status, 401);
  assert.equal((await memberLink(request('/m/x'), params({ code: 'x'.repeat(22) }))).status, 404);
  const h = await host();
  assert.deepEqual((await claims(await hostToken(request('/x', [h], {}), params({ id: s.id })))).grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
});
