import { beforeEach, describe, expect, test } from 'vitest';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.CLINICIAN_PASSCODE = 'clinician passcode for tests';
const lib = await import('../api/_lib.js');
const { memoryStore, setStore } = await import('../api/_store.js');
const signIn = await import('../api/clinic/sign-in.js');
const me = await import('../api/clinic/me.js');
const visits = await import('../api/clinic/visits.js');
const admit = await import('../api/clinic/visits/[id]/admit.js');
const end = await import('../api/clinic/visits/[id]/end.js');
const clinicianToken = await import('../api/clinic/visits/[id]/token.js');
const checkIn = await import('../api/visits/[id]/check-in.js');
const status = await import('../api/visits/[id]/status.js');
const patientToken = await import('../api/visits/[id]/token.js');

const closed: string[] = [];
beforeEach(() => {
  setStore(memoryStore());
  closed.length = 0;
  lib.setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as never);
});

function req(path: string, method = 'POST', body?: unknown, cookie?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = `other=1; ${cookie}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0];

async function clinician(): Promise<string> {
  const res = await signIn.POST(req('/api/clinic/sign-in', 'POST', { passcode: 'clinician passcode for tests' }));
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
  return cookieOf(res);
}
async function newVisit(doctor: string): Promise<string> {
  const res = await visits.POST(req('/api/clinic/visits', 'POST', undefined, doctor));
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}
async function arrive(id: string, name: string, cookie?: string): Promise<Response> {
  return checkIn.POST(req(`/api/visits/${id}/check-in`, 'POST', { name }, cookie));
}

describe('clinician sign-in', () => {
  test('only the passcode signs in; clinic functions need the cookie', async () => {
    expect((await signIn.POST(req('/api/clinic/sign-in', 'POST', { passcode: 'wrong' }))).status).toBe(403);
    expect((await visits.GET(req('/api/clinic/visits', 'GET'))).status).toBe(401);
    expect((await visits.POST(req('/api/clinic/visits'))).status).toBe(401);
    expect(await (await me.GET(req('/api/clinic/me', 'GET'))).json()).toEqual({ clinician: false });
    const doctor = await clinician();
    expect(await (await me.GET(req('/api/clinic/me', 'GET', undefined, doctor))).json()).toEqual({ clinician: true });
    expect((await visits.POST(req('/api/clinic/visits', 'POST', undefined, `${doctor.split('.')[0]}.forged`))).status).toBe(401);
  });

  test('a short passcode in the environment is a setting error', async () => {
    process.env.CLINICIAN_PASSCODE = 'short';
    try {
      const res = await signIn.POST(req('/api/clinic/sign-in', 'POST', { passcode: 'short' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: string }).error).toMatch(/CLINICIAN_PASSCODE/);
    } finally {
      process.env.CLINICIAN_PASSCODE = 'clinician passcode for tests';
    }
  });
});

describe('the waiting room', () => {
  test('the patient gets a token only after the clinician admits them', async () => {
    const doctor = await clinician();
    const id = await newVisit(doctor);
    expect(lib.roomOf(id)).toMatch(/^visit-[a-z0-9]{10}$/);

    const arrived = await arrive(id, ' Ana\u0000 ');
    expect(arrived.status).toBe(200);
    const patient = cookieOf(arrived);
    expect(await (await status.GET(req(`/api/visits/${id}/status`, 'GET', undefined, patient))).json()).toEqual({ status: 'waiting' });

    // Before Admit: no token.
    const early = await patientToken.POST(req(`/api/visits/${id}/token`, 'POST', undefined, patient));
    expect(early.status).toBe(403);

    const list = (await (await visits.GET(req('/api/clinic/visits', 'GET', undefined, doctor))).json()) as { visits: { id: string; name: string; status: string; patient?: string }[] };
    expect(list.visits[0]).toMatchObject({ id, name: 'Ana', status: 'waiting' });
    expect(list.visits[0].patient).toBeUndefined();

    expect((await admit.POST(req(`/api/clinic/visits/${id}/admit`, 'POST', undefined, doctor))).status).toBe(200);
    expect((await admit.POST(req(`/api/clinic/visits/${id}/admit`, 'POST', undefined, doctor))).status).toBe(409);
    expect(await (await status.GET(req(`/api/visits/${id}/status`, 'GET', undefined, patient))).json()).toEqual({ status: 'admitted' });

    const res = await patientToken.POST(req(`/api/visits/${id}/token`, 'POST', undefined, patient));
    expect(res.status).toBe(200);
    const { claims } = decodeToken(((await res.json()) as { token: string }).token);
    expect(claims.room).toBe(lib.roomOf(id));
    expect(claims.sub).toMatch(/^patient-[0-9a-f-]{36}$/);
    expect(claims.name).toBe('Ana');
    expect(claims.exp - claims.iat).toBe(patientToken.TTL);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });

    const doc = await clinicianToken.POST(req(`/api/clinic/visits/${id}/token`, 'POST', undefined, doctor));
    expect(decodeToken(((await doc.json()) as { token: string }).token).claims.room).toBe(lib.roomOf(id));
  });

  test('a second patient with the same link, a forged id or no cookie gets nothing', async () => {
    const doctor = await clinician();
    const id = await newVisit(doctor);
    const ana = cookieOf(await arrive(id, 'Ana'));
    expect((await arrive(id, 'Bo')).status).toBe(409);
    // The same patient after a reload keeps the visit.
    expect((await arrive(id, 'Ana', ana)).status).toBe(200);
    await admit.POST(req(`/api/clinic/visits/${id}/admit`, 'POST', undefined, doctor));

    expect((await patientToken.POST(req(`/api/visits/${id}/token`))).status).toBe(401);
    const other = await newVisit(doctor);
    const bo = cookieOf(await arrive(other, 'Bo'));
    expect((await patientToken.POST(req(`/api/visits/${id}/token`, 'POST', undefined, bo))).status).toBe(401);
    const [random] = id.split('-');
    expect((await patientToken.POST(req(`/api/visits/${random}-000000000000/token`, 'POST', undefined, ana))).status).toBe(404);
    expect((await arrive(`${random}-000000000000`, 'Ana')).status).toBe(404);
    // A valid id the store does not know (made with this key, never created).
    expect((await arrive(lib.newVisitId(), 'Ana')).status).toBe(404);
  });

  test('End visit closes the room, and no token is minted after it', async () => {
    const doctor = await clinician();
    const id = await newVisit(doctor);
    const patient = cookieOf(await arrive(id, 'Ana'));
    await admit.POST(req(`/api/clinic/visits/${id}/admit`, 'POST', undefined, doctor));
    expect((await end.POST(req(`/api/clinic/visits/${id}/end`, 'POST', undefined, doctor))).status).toBe(200);
    expect(closed).toEqual([lib.roomOf(id)]);
    expect((await patientToken.POST(req(`/api/visits/${id}/token`, 'POST', undefined, patient))).status).toBe(410);
    expect((await clinicianToken.POST(req(`/api/clinic/visits/${id}/token`, 'POST', undefined, doctor))).status).toBe(410);
    expect((await arrive(id, 'Ana', patient)).status).toBe(410);
    expect(await (await status.GET(req(`/api/visits/${id}/status`, 'GET', undefined, patient))).json()).toEqual({ status: 'ended' });
    expect((await end.POST(req(`/api/clinic/visits/${id}/end`))).status).toBe(401);
  });

  test('a room nobody joined: not_found from close is not an error', async () => {
    lib.setRest({ rooms: { close: async () => Promise.reject(Object.assign(new Error('no room'), { code: 'not_found' })) } } as never);
    const doctor = await clinician();
    const id = await newVisit(doctor);
    expect((await end.POST(req(`/api/clinic/visits/${id}/end`, 'POST', undefined, doctor))).status).toBe(200);
  });
});

describe('ids and cookies', () => {
  test('a changed visit id names no room', () => {
    const id = lib.newVisitId();
    const [random, tag] = id.split('-');
    const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
    expect(lib.roomOf(`${other}-${tag}`)).toBeNull();
    for (const bad of ['', random, 42, null]) expect(lib.roomOf(bad)).toBeNull();
  });

  test('an expired or forged cookie is no session, and a patient cookie does not open the clinic', () => {
    const old = lib.seal(lib.CLINICIAN_COOKIE, { identity: 'c', name: 'x' }, Date.now() - 13 * 3600_000);
    expect(lib.unseal(lib.CLINICIAN_COOKIE, old)).toBeNull();
    const patient = lib.seal(lib.PATIENT_COOKIE, { visit: 'v', identity: 'p', name: 'x' });
    expect(lib.unseal(lib.CLINICIAN_COOKIE, patient)).toBeNull();
    expect(lib.unseal(lib.PATIENT_COOKIE, patient)).toMatchObject({ visit: 'v' });
  });

  test('without the secret the functions answer 500 and say what to set', async () => {
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    try {
      const res = await arrive('abcdefghij-000000000000', 'Ana');
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: string }).error).toMatch(/PURPLEUME_API_SECRET/);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
    }
  });
});
