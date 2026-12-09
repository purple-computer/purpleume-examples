import { AccessToken, decodeToken, PurpleumeClient } from '@purpleume/server';
import { expect, test } from 'vitest';

import { newVisitId, type Patient } from '../src/lib/server/session.ts';
import { MemoryStore } from '../src/lib/server/store.ts';
import { admit, checkIn, clinicianToken, createVisit, endVisit, listForClinic, patientToken, visitStatus, type Deps } from '../src/lib/server/visits.ts';
import { API_SECRET } from './secrets.ts';

/** purpleUMe's REST API, faked: records the requests and answers with `status`. */
function fakeRest(status = 204, body = '') {
  const requests: { method: string; url: string }[] = [];
  const client = new PurpleumeClient({
    apiSecret: API_SECRET,
    maxRetries: 0,
    fetch: async (input, init) => {
      requests.push({ method: init?.method ?? 'GET', url: String(input) });
      return new Response(status === 204 ? null : body, { status, headers: { 'content-type': 'application/json' } });
    },
  });
  return { client, requests };
}

function deps(rest = fakeRest()): Deps & { requests: typeof rest.requests } {
  return { secret: API_SECRET, store: new MemoryStore(), tokens: new AccessToken({ apiSecret: API_SECRET }), rest: rest.client, requests: rest.requests };
}

const clinician = { identity: 'clinician-1', name: 'Clinician' };

test('no patient token before Admit, one after it for this room and identity, none after End visit', async () => {
  const d = deps();
  const { body: visit } = await createVisit(d);
  const id = String(visit.id);
  expect(visit).toMatchObject({ status: 'open', path: `/visit/${id}` });

  expect((await patientToken(d, id, null)).status).toBe(401);
  const arrived = await checkIn(d, id, null, '  Ana  ');
  expect(arrived).toMatchObject({ status: 200, body: { status: 'waiting' } });
  const patient = arrived.patient as Patient;
  expect(patient).toMatchObject({ visit: id, name: 'Ana' });
  expect(patient.identity).toMatch(/^patient-[0-9a-f-]{36}$/);

  expect(await patientToken(d, id, patient)).toEqual({ status: 403, body: { error: 'please wait: the clinician has not admitted you yet' } });
  expect(await visitStatus(d, id, patient)).toEqual({ status: 200, body: { status: 'waiting' } });

  // The clinic's list does not show the patient's identity.
  const list = await listForClinic(d);
  expect(JSON.stringify(list.body)).not.toContain(patient.identity);

  expect((await admit(d, id)).status).toBe(200);
  const answer = await patientToken(d, id, patient);
  const { claims } = decodeToken(String(answer.body.token));
  expect(claims.room).toBe(`visit-${id.slice(0, 10)}`);
  expect(claims.sub).toBe(patient.identity);
  expect(claims.name).toBe('Ana');
  expect(claims.exp - claims.iat).toBe(600);
  expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });

  const theirs = decodeToken(String((await clinicianToken(d, id, clinician)).body.token)).claims;
  expect(theirs).toMatchObject({ room: claims.room, sub: 'clinician-1' });

  expect((await endVisit(d, id)).body).toMatchObject({ status: 'ended' });
  expect(d.requests).toEqual([{ method: 'DELETE', url: `https://api.purpleume.com/v1/rooms/${claims.room}` }]);
  expect(await patientToken(d, id, patient)).toEqual({ status: 410, body: { error: 'this visit has ended' } });
  expect((await clinicianToken(d, id, clinician)).status).toBe(410);
  expect((await checkIn(d, id, patient, 'Ana')).status).toBe(410);
});

test('someone else with the link cannot take the visit or its token', async () => {
  const d = deps();
  const id = String((await createVisit(d)).body.id);
  const first = (await checkIn(d, id, null, 'Ana')).patient as Patient;
  const other = await checkIn(d, id, null, 'Mallory');
  expect(other).toEqual({ status: 409, body: { error: 'someone else has checked in for this visit' } });
  await admit(d, id);
  const forged: Patient = { visit: id, identity: 'patient-forged', name: 'Mallory' };
  expect((await patientToken(d, id, forged)).status).toBe(403);
  // A cookie of another visit is not one for this visit.
  expect((await patientToken(d, id, { ...first, visit: newVisitId(API_SECRET) })).status).toBe(401);
  // The same patient may check in again (a reload) and keeps the identity.
  const again = await checkIn(d, id, first, 'Ana');
  expect(again).toMatchObject({ status: 200, body: { status: 'admitted' } });
  expect(again.patient?.identity).toBe(first.identity);
});

test('made-up visit ids are refused before the store is asked', async () => {
  const d = deps();
  const fake = 'abcdefghjk-000000000000';
  expect((await checkIn(d, fake, null, 'Ana')).status).toBe(404);
  expect((await patientToken(d, fake, null)).status).toBe(404);
  expect((await admit(d, fake)).status).toBe(404);
  expect((await endVisit(d, fake)).status).toBe(404);
  expect(d.requests).toEqual([]);
  const id = String((await createVisit(d)).body.id);
  expect(await checkIn(d, id, null, '\u0000 ')).toEqual({ status: 400, body: { error: 'enter your name' } });
  expect(await admit(d, id)).toEqual({ status: 409, body: { error: 'nobody is waiting for this visit' } });
});

test('End visit when nobody is in the room: not_found from rooms.close is not an error', async () => {
  const d = deps(fakeRest(404, JSON.stringify({ error: { code: 'not_found', message: 'no such room' } })));
  const id = String((await createVisit(d)).body.id);
  expect((await endVisit(d, id)).status).toBe(200);
  expect(d.requests).toHaveLength(1);
});
