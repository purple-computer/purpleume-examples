import { cookieOf, params, request } from './helpers';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { POST as signIn } from '../app/api/host/sign-in/route';
import { POST as createCall } from '../app/api/calls/route';
import { POST as endCall } from '../app/api/calls/[id]/end/route';
import { GET as joinInfo } from '../app/api/join/[code]/route';
import { POST as token } from '../app/api/join/[code]/token/route';

process.env.HOST_PASSCODE = 'coordinator passcode for tests';

let closed: string[] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  closed = [];
  setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as unknown as Rest);
});

async function host(): Promise<string> {
  const res = await signIn(request('/x', [], { passcode: 'coordinator passcode for tests' }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function call(h: string) {
  const res = await createCall(request('/api/calls', [h], { deaf: 'Ana', hearing: 'Bo', interpreter: 'Cy' }));
  assert.equal(res.status, 201);
  return (await res.json()) as { id: string; links: Record<string, string> };
}
const codeOf = (path: string) => path.slice(3);
const claimsOf = async (code: string) => decodeToken((await (await token(request('/x', [], {}), params({ code }))).json()).token).claims;

test('each link gets the role the server gave it; every page learns the interpreter identity', async () => {
  const c = await call(await host());
  const interpreter = `interpreter-${c.id}`;
  for (const role of ['deaf', 'hearing', 'interpreter']) {
    const code = codeOf(c.links[role]);
    const info = await (await joinInfo(request('/x'), params({ code }))).json();
    assert.equal(info.role, role);
    assert.equal(info.interpreter, interpreter);
    const claims = await claimsOf(code);
    assert.equal(claims.room, `slr-${c.id}`);
    assert.equal(claims.sub, `${role}-${c.id}`);
    assert.equal(claims.maxResolution, '720p', 'the same maximum resolution in every token of the room');
    assert.equal(claims.metadata, JSON.stringify({ role }));
  }
  const i = await claimsOf(codeOf(c.links.interpreter));
  assert.equal(i.name, 'Cy (interpreter)');
  assert.deepEqual(i.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
  assert.deepEqual((await claimsOf(codeOf(c.links.deaf))).grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
});

test('ending a call closes the room and the links stop working; not_found is fine', async () => {
  const h = await host();
  const c = await call(h);
  assert.equal((await endCall(request('/x', [h], {}), params({ id: c.id }))).status, 200);
  assert.deepEqual(closed, [`slr-${c.id}`]);
  assert.equal((await token(request('/x', [], {}), params({ code: codeOf(c.links.deaf) }))).status, 404);
  assert.equal((await joinInfo(request('/x'), params({ code: codeOf(c.links.deaf) }))).status, 404);

  const other = await call(h);
  setRest({ rooms: { close: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.equal((await endCall(request('/x', [h], {}), params({ id: other.id }))).status, 200);
});

test('only the coordinator creates and ends calls; made-up codes get nothing', async () => {
  const h = await host();
  const c = await call(h);
  assert.equal((await createCall(request('/x', [], { deaf: 'a', hearing: 'b', interpreter: 'c' }))).status, 401);
  assert.equal((await endCall(request('/x', [], {}), params({ id: c.id }))).status, 401);
  const forged = `slr-host=${Buffer.from(JSON.stringify({ role: 'host', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await createCall(request('/x', [forged], { deaf: 'a', hearing: 'b', interpreter: 'c' }))).status, 401);
  assert.equal((await signIn(request('/x', [], { passcode: 'nope' }))).status, 403);
  assert.equal((await createCall(request('/x', [h], { deaf: 'a', hearing: '', interpreter: 'c' }))).status, 400);
  assert.equal((await token(request('/x', [], {}), params({ code: 'x'.repeat(22) }))).status, 404);
  assert.equal((await token(request('/x', [], {}), params({ code: '../../etc' }))).status, 404);
});
