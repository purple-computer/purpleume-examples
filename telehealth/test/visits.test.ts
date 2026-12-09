import { cookieOf, params, request } from './helpers';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { POST as signIn } from '../app/api/clinic/sign-in/route';
import { GET as listVisits, POST as newVisit } from '../app/api/clinic/visits/route';
import { POST as admit } from '../app/api/clinic/visits/[id]/admit/route';
import { POST as end } from '../app/api/clinic/visits/[id]/end/route';
import { POST as clinicianToken } from '../app/api/clinic/visits/[id]/token/route';
import { POST as checkIn } from '../app/api/visits/[id]/check-in/route';
import { GET as status } from '../app/api/visits/[id]/status/route';
import { POST as patientToken } from '../app/api/visits/[id]/token/route';

process.env.CLINICIAN_PASSCODE = 'clinic passcode for tests';

let closed: string[] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  closed = [];
  setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as unknown as Rest);
});

async function clinician(): Promise<string> {
  const res = await signIn(request('/api/clinic/sign-in', [], { passcode: 'clinic passcode for tests' }));
  assert.equal(res.status, 204);
  return cookieOf(res);
}
async function visit(c: string): Promise<string> {
  const res = await newVisit(request('/api/clinic/visits', [c], {}));
  assert.equal(res.status, 201);
  const v = await res.json();
  assert.equal(v.path, `/visit/${v.id}`);
  return v.id;
}
async function patient(id: string, name = 'Ana'): Promise<string> {
  const res = await checkIn(request(`/api/visits/${id}/check-in`, [], { name }), params({ id }));
  assert.equal(res.status, 200);
  return cookieOf(res);
}

test('no token before Admit; after Admit, a token for the visit room with camera and microphone only', async () => {
  const c = await clinician();
  const id = await visit(c);
  const p = await patient(id);
  assert.deepEqual(await (await status(request(`/api/visits/${id}/status`, [p]), params({ id }))).json(), { status: 'waiting' });
  assert.equal((await patientToken(request('/x', [p], {}), params({ id }))).status, 403);

  const lobby = await (await listVisits(request('/api/clinic/visits', [c]))).json();
  assert.equal(lobby.visits[0].status, 'waiting');
  assert.equal(lobby.visits[0].name, 'Ana');
  assert.equal(lobby.visits[0].patient, undefined, 'the clinic page does not see the identity');

  assert.equal((await admit(request('/x', [c], {}), params({ id }))).status, 200);
  assert.equal((await (await status(request('/x', [p]), params({ id }))).json()).status, 'admitted');
  const claims = decodeToken((await (await patientToken(request('/x', [p], {}), params({ id }))).json()).token).claims;
  assert.equal(claims.room, `visit-${id}`);
  assert.match(claims.sub, /^patient-[0-9a-f-]{36}$/);
  assert.equal(claims.name, 'Ana');
  assert.equal(claims.exp - claims.iat, 600);
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });

  const ct = decodeToken((await (await clinicianToken(request('/x', [c], {}), params({ id }))).json()).token).claims;
  assert.equal(ct.room, `visit-${id}`);
  assert.equal(ct.sub, 'clinician');
});

test('End visit closes the room and no token is minted afterwards; not_found from the close is fine', async () => {
  const c = await clinician();
  const id = await visit(c);
  const p = await patient(id);
  await admit(request('/x', [c], {}), params({ id }));
  assert.equal((await end(request('/x', [c], {}), params({ id }))).status, 200);
  assert.deepEqual(closed, [`visit-${id}`]);
  assert.equal((await patientToken(request('/x', [p], {}), params({ id }))).status, 410);
  assert.equal((await clinicianToken(request('/x', [c], {}), params({ id }))).status, 410);
  assert.equal((await checkIn(request('/x', [p], { name: 'Ana' }), params({ id }))).status, 410);

  const other = await visit(c);
  setRest({ rooms: { close: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  assert.equal((await end(request('/x', [c], {}), params({ id: other }))).status, 200);
});

test('one patient per visit; a cookie for another visit or a forged one gets nothing', async () => {
  const c = await clinician();
  const id = await visit(c);
  const ana = await patient(id, 'Ana');
  // Ana reloads and checks in again: fine. Someone else with the link: refused.
  assert.equal((await checkIn(request('/x', [ana], { name: 'Ana' }), params({ id }))).status, 200);
  assert.equal((await checkIn(request('/x', [], { name: 'Bo' }), params({ id }))).status, 409);
  await admit(request('/x', [c], {}), params({ id }));

  const second = await visit(c);
  const bo = await patient(second, 'Bo');
  // Bo's cookie is for the second visit.
  assert.equal((await patientToken(request('/x', [bo], {}), params({ id }))).status, 401);
  const forged = `th-patient=${Buffer.from(JSON.stringify({ visit: id, identity: 'x', name: 'x', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await patientToken(request('/x', [forged], {}), params({ id }))).status, 401);
  assert.equal((await checkIn(request('/x', [], { name: ' ' }), params({ id: second }))).status, 400);
  assert.equal((await checkIn(request('/x', [], { name: 'Cy' }), params({ id: 'nope' }))).status, 404);
});

test('clinic routes need the clinician cookie; Admit needs a waiting patient', async () => {
  const c = await clinician();
  const id = await visit(c);
  const p = await patient(id);
  for (const route of [admit, end, clinicianToken]) assert.equal((await route(request('/x', [p], {}), params({ id }))).status, 401);
  assert.equal((await newVisit(request('/x', [], {}))).status, 401);
  assert.equal((await listVisits(request('/x', [p]))).status, 401);
  assert.equal((await signIn(request('/x', [], { passcode: 'nope' }))).status, 403);
  const open = await visit(c);
  assert.equal((await admit(request('/x', [c], {}), params({ id: open }))).status, 409);
  const forged = `th-clinician=${Buffer.from(JSON.stringify({ role: 'clinician', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await newVisit(request('/x', [forged], {}))).status, 401);
});
