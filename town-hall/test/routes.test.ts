import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { request } from './helpers';
import { setRest, type Rest } from '../lib/purpleume';
import { cleanQuestion, isHost } from '../lib/town-hall';
import { POST as signIn } from '../app/api/sign-in/route';
import { POST as token, TTL } from '../app/api/token/route';
import { POST as onScreen } from '../app/api/on-screen/route';

process.env.HOST_PASSCODE = 'host passcode for tests';
process.env.EMPLOYEE_PASSCODE = 'employee passcode for tests';

async function cookie(role: string, passcode: string, name = 'Kim'): Promise<string> {
  const res = await signIn(request('/api/sign-in', null, { role, name, passcode }));
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie')!.split(';')[0];
}
const withCookie = (path: string, c: string, body?: unknown) =>
  new Request(`http://localhost${path}`, { method: 'POST', headers: { cookie: c, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

test('each role signs in with its own passcode only', async () => {
  assert.equal((await signIn(request('/api/sign-in', null, { role: 'host', name: 'Kim', passcode: 'employee passcode for tests' }))).status, 403);
  assert.equal((await signIn(request('/api/sign-in', null, { role: 'employee', name: 'Kim', passcode: 'host passcode for tests' }))).status, 403);
  assert.equal((await signIn(request('/api/sign-in', null, { role: 'host', name: '', passcode: 'host passcode for tests' }))).status, 400);
  // Any other role is an employee.
  const res = await signIn(request('/api/sign-in', null, { role: 'admin', name: 'Kim', passcode: 'employee passcode for tests' }));
  assert.deepEqual(await res.json(), { role: 'employee' });
});

test('hosts get a token to publish camera, microphone and screen; employees a viewer token that can send questions', async () => {
  const host = decodeToken((await (await token(withCookie('/api/token', await cookie('host', 'host passcode for tests', 'Lee')))).json()).token).claims;
  assert.equal(host.room, 'town-hall');
  assert.ok(isHost(host.sub));
  assert.equal(host.name, 'Lee');
  assert.equal(host.exp - host.iat, TTL);
  assert.deepEqual(host.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });

  const employee = decodeToken((await (await token(withCookie('/api/token', await cookie('employee', 'employee passcode for tests')))).json()).token).claims;
  assert.equal(employee.room, 'town-hall');
  assert.equal(isHost(employee.sub), false);
  assert.match(employee.sub, /^e-[0-9a-f-]{36}$/);
  assert.deepEqual(employee.grants, { publish: false, subscribe: true, sources: [], message: true });
  assert.deepEqual(JSON.parse(employee.metadata!), { role: 'employee' });

  assert.equal((await token(request('/api/token', null))).status, 401);
  assert.equal((await token(new Request('http://localhost/api/token', { method: 'POST', headers: { cookie: 'town-hall=e30.forged' } }))).status, 401);
});

test('only a host puts a question on screen, and it goes to the room from the server', async () => {
  const sent: unknown[] = [];
  setRest({ rooms: { sendMessage: async (room: string, req: unknown) => void sent.push([room, req]) } } as unknown as Rest);
  const host = await cookie('host', 'host passcode for tests');
  const employee = await cookie('employee', 'employee passcode for tests');

  assert.equal((await onScreen(withCookie('/api/on-screen', employee, { question: 'Mine first', asker: 'Me' }))).status, 403);
  assert.equal((await onScreen(request('/api/on-screen', null, { question: 'x' }))).status, 403);
  assert.equal((await onScreen(withCookie('/api/on-screen', host, { question: '   ' }))).status, 400);
  assert.equal(sent.length, 0);

  const res = await onScreen(withCookie('/api/on-screen', host, { question: 'What  is\nthe plan​ for 2027?', asker: 'Ana' }));
  assert.equal(res.status, 200);
  await onScreen(withCookie('/api/on-screen', host, { question: null }));
  assert.deepEqual(sent, [
    ['town-hall', { topic: 'on-screen', payload: JSON.stringify({ question: 'What is the plan for 2027?', asker: 'Ana' }) }],
    ['town-hall', { topic: 'on-screen', payload: JSON.stringify({ question: null }) }],
  ]);

  setRest({ rooms: { sendMessage: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.equal((await onScreen(withCookie('/api/on-screen', host, { question: 'Anyone?' }))).status, 409);
});

test('questions are one line of at most 280 characters', () => {
  assert.equal(cleanQuestion('  a\n\tb  '), 'a b');
  assert.equal(cleanQuestion('x'.repeat(400)).length, 280);
  assert.equal(cleanQuestion(42), '');
});
