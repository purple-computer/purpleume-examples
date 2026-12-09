// The server routes over HTTP, on a built copy of the application: the
// cookies, the clinician check in front of every clinic route, and the
// patient's token only after Admit. End visit (the REST API) is tested in
// visits.test.ts with a stand-in.
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET, PASSCODE } from './secrets';

describe('server routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, clinicianPasscode: PASSCODE } },
  });

  /** A request with this cookie; returns the status, the JSON body and the cookie set (if any). */
  async function call(method: string, path: string, cookie = '', body?: unknown) {
    const res = await fetch(path, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set || cookie };
  }

  test('the pages and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Online clinic');
    expect(await $fetch('/healthz')).toBe('ok');
    expect(await $fetch('/clinic/sign-in')).toContain('Clinician passcode');
  });

  test('a visit from sign-in to Admit, over HTTP', async () => {
    expect((await call('GET', '/api/clinic/visits')).status).toBe(401);
    expect((await call('POST', '/api/clinic/session', '', { passcode: 'wrong passcode, sorry' })).status).toBe(403);
    const clinic = await call('POST', '/api/clinic/session', '', { passcode: PASSCODE });
    expect(clinic.cookie).toMatch(/^th-clinician=/);
    expect((await call('GET', '/api/clinic/session', clinic.cookie)).body).toEqual({ clinician: true });

    const visit = await call('POST', '/api/clinic/visits', clinic.cookie);
    expect(visit.status).toBe(200);
    const id = visit.body.id as string;

    const patient = await call('POST', `/api/visits/${id}/check-in`, '', { name: 'Ana' });
    expect(patient).toMatchObject({ status: 200, body: { status: 'waiting' } });
    expect(patient.cookie).toMatch(/^th-patient=/);
    expect(await call('POST', `/api/visits/${id}/token`, patient.cookie)).toMatchObject({ status: 403 });
    expect((await call('POST', `/api/visits/${id}/check-in`, '', { name: 'Mallory' })).status).toBe(409);

    // The patient cannot admit themselves.
    expect((await call('POST', `/api/clinic/visits/${id}/admit`, patient.cookie)).status).toBe(401);
    expect((await call('POST', `/api/clinic/visits/${id}/admit`, clinic.cookie)).status).toBe(200);
    expect((await call('GET', `/api/visits/${id}/status`, patient.cookie)).body).toEqual({ status: 'admitted' });

    const token = await call('POST', `/api/visits/${id}/token`, patient.cookie);
    const { claims } = decodeToken(token.body.token);
    expect(claims.room).toBe(`visit-${id.slice(0, 10)}`);
    expect(claims.sub).toMatch(/^patient-/);
    const theirs = decodeToken((await call('POST', `/api/clinic/visits/${id}/token`, clinic.cookie)).body.token).claims;
    expect(theirs.room).toBe(claims.room);
    expect(theirs.sub).toMatch(/^clinician-/);
  });

  test('made-up ids and forged cookies are refused', async () => {
    expect((await call('POST', '/api/visits/abcdefghjk-000000000000/check-in', '', { name: 'Ana' })).status).toBe(404);
    expect((await call('GET', '/api/clinic/visits', 'th-clinician=eyJ4IjoxfQ.forged')).status).toBe(401);
  });

  test('a webhook without the signing secret set is refused', async () => {
    const res = await fetch('/api/webhooks/purpleume', { method: 'POST', body: '{"id":"evt_1","type":"room.started"}' });
    expect(res.status).toBe(500);
  });
});
