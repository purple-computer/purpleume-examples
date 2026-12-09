import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { request, sessionCookie, standInRest } from './helpers';
import { floor, teams } from '../lib/office';
import { personOf } from '../lib/session';
import { POST as signIn } from '../app/api/sign-in/route';
import { GET as floorRoute } from '../app/api/floor/route';
import { POST as token } from '../app/api/token/route';
import { POST as knock } from '../app/api/knock/route';
import { GET as healthz } from '../app/healthz/route';

test('teams come from TEAMS, each with a stable room name', () => {
  assert.deepEqual(teams(), [
    { name: 'Design', room: 'test-office-design' },
    { name: 'Customer Success', room: 'test-office-customer-success' },
  ]);
});

test('signing in needs the passcode and a name; the cookie carries a random id and the name', async () => {
  assert.equal((await signIn(request('/api/sign-in', { body: { passcode: 'nope', name: 'Ana' } }))).status, 403);
  assert.equal((await signIn(request('/api/sign-in', { body: { passcode: 'correct-horse-battery', name: ' ' } }))).status, 400);
  const res = await signIn(request('/api/sign-in', { body: { passcode: 'correct-horse-battery', name: 'Ana Lima' } }));
  const value = (res.headers.get('set-cookie') ?? '').match(/^virtual-office-session=([^;]+)/)![1];
  const who = personOf(value);
  assert.equal(who?.name, 'Ana Lima');
  assert.match(who!.id, /^u-[0-9a-f-]{12}$/);
  assert.equal(personOf(value.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))), null);
});

test('the token is for the team room the person picked, with their id and name', async () => {
  const cookie = sessionCookie('Ana');
  assert.equal((await token(request('/api/token', { body: { team: 'Design' } }))).status, 401);
  assert.equal((await token(request('/api/token', { cookie, body: { team: 'Finance' } }))).status, 404);
  const { claims } = decodeToken((await (await token(request('/api/token', { cookie, body: { team: 'Customer Success' } }))).json()).token);
  assert.equal(claims.room, 'test-office-customer-success');
  assert.equal(claims.sub, personOf(cookie.split('=')[1])!.id);
  assert.equal(claims.name, 'Ana');
  assert.deepEqual(claims.grants?.sources, ['camera', 'microphone', 'screen']);
});

test('the floor plan lists people in open team rooms only, with their microphone', async () => {
  const calls = standInRest({
    'test-office-design': [
      { identity: 'u-1', name: 'Ana', tracks: [{ source: 'microphone', muted: false }] },
      { identity: 'u-2', name: 'Ben', tracks: [{ source: 'microphone', muted: true }, { source: 'camera', muted: false }] },
    ],
    'another-app-room': [{ identity: 'x', tracks: [] }],
  });
  assert.deepEqual(await floor(), [
    {
      team: 'Design',
      room: 'test-office-design',
      people: [
        { identity: 'u-1', name: 'Ana', microphone: true, camera: false },
        { identity: 'u-2', name: 'Ben', microphone: false, camera: true },
      ],
    },
    { team: 'Customer Success', room: 'test-office-customer-success', people: [] },
  ]);
  // One list of rooms, then only the team room that is open.
  assert.deepEqual(calls, [['listAll'], ['list', 'test-office-design']]);
});

test('the floor route needs a session', async () => {
  standInRest({});
  assert.equal((await floorRoute(request('/api/floor', { method: 'GET' }))).status, 401);
  const res = await floorRoute(request('/api/floor', { method: 'GET', cookie: sessionCookie() }));
  assert.equal((await res.json()).teams.length, 2);
});

test('a knock goes from the server to that one person, and 404 when they left', async () => {
  const calls = standInRest({ 'test-office-design': [{ identity: 'u-2', name: 'Ben', tracks: [] }] });
  const cookie = sessionCookie('Ana');
  assert.equal((await knock(request('/api/knock', { body: { team: 'Design', to: 'u-2' } }))).status, 401);
  assert.equal((await knock(request('/api/knock', { cookie, body: { team: 'Design', to: 'u-2', text: 'Got a minute?' } }))).status, 200);
  assert.deepEqual(calls.at(-1), ['sendMessage', 'test-office-design', { topic: 'knock', payload: JSON.stringify({ from: 'Ana', text: 'Got a minute?' }), to: ['u-2'] }]);
  assert.equal((await knock(request('/api/knock', { cookie, body: { team: 'Design', to: 'u-9' } }))).status, 404);
  assert.equal((await knock(request('/api/knock', { cookie, body: { team: 'Nope', to: 'u-2' } }))).status, 400);
});

test('GET /healthz answers without settings', async () => {
  assert.equal((await healthz()).status, 200);
});
