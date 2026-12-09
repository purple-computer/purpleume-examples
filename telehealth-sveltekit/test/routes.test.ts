// The hooks, the form actions and the +server.ts routes, called as SvelteKit
// calls them, with a cookie jar per browser: the clinician check in front of
// every clinic action and route, and the patient's token only after Admit.
// End visit (the REST API) is tested in visits.test.ts with a stand-in.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
  CLINICIAN_PASSCODE: 'test passcode of the clinic',
  PURPLEUME_WEBHOOK_SECRET: undefined,
  // No Redis: the visits are in memory, as on your computer.
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
  VERCEL: undefined,
}));
vi.mock('$app/env/private', () => env);
vi.mock('$app/env', () => ({ dev: true }));

const { handle } = await import('../src/hooks.server.ts');
const signIn = await import('../src/routes/clinic/sign-in/+page.server.ts');
const desk = await import('../src/routes/clinic/(desk)/+page.server.ts');
const checkIn = await import('../src/routes/api/visits/[id]/check-in/+server.ts');
const status = await import('../src/routes/api/visits/[id]/status/+server.ts');
const patientToken = await import('../src/routes/api/visits/[id]/token/+server.ts');
const clinicianToken = await import('../src/routes/api/clinic/visits/[id]/token/+server.ts');
const webhook = await import('../src/routes/api/webhooks/purpleume/+server.ts');

/** One browser: its cookies, kept between requests like a real one. */
class Browser {
  jar = new Map<string, string>();
  cookies = {
    get: (name: string) => this.jar.get(name),
    set: (name: string, value: string) => void (value ? this.jar.set(name, value) : this.jar.delete(name)),
  };

  /** Runs the hook (cookies into locals), then `run` with the event. Returns the status and the body, or what was thrown. */
  async send(path: string, run: (event: never) => unknown, init: RequestInit = {}, params: Record<string, string> = {}) {
    const url = new URL(path, 'http://localhost');
    const event = { url, params, request: new Request(url, init), cookies: this.cookies, locals: {}, getClientAddress: () => '192.0.2.10', parent: async () => ({}) };
    let result: unknown;
    try {
      const res = await handle({ event, resolve: async () => ((result = await run(event as never)), new Response()) } as never);
      if (res.status === 429) return { status: 429, body: await res.json() };
    } catch (err) {
      const e = err as { status?: number; location?: string; body?: { message?: string } };
      return { status: e.status ?? 0, body: e.body ?? null, location: e.location };
    }
    if (result instanceof Response) {
      const text = await result.text();
      return { status: result.status, body: text ? JSON.parse(text) : null };
    }
    const failed = result as { status?: number; data?: unknown } | undefined;
    return { status: failed?.status ?? 200, body: failed?.data ?? result };
  }

  json(path: string, run: (event: never) => unknown, method = 'POST', body?: unknown, params: Record<string, string> = {}) {
    const init: RequestInit = { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined };
    return this.send(path, run, init, params);
  }

  form(path: string, run: (event: never) => unknown, fields: Record<string, string>) {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    return this.send(path, run, { method: 'POST', body });
  }
}

describe('a visit from sign-in to Admit', () => {
  test('the clinician signs in, makes a visit, and admits the patient who checked in', async () => {
    const clinic = new Browser();
    const patient = new Browser();
    const stranger = new Browser();

    expect((await clinic.send('/clinic', desk.load)).status).toBe(401);
    expect((await clinic.form('/clinic/sign-in', signIn.actions.default, { passcode: 'wrong passcode, sorry' })).status).toBe(403);
    const signedIn = await clinic.form('/clinic/sign-in', signIn.actions.default, { passcode: env.CLINICIAN_PASSCODE });
    expect(signedIn).toMatchObject({ status: 303, location: '/clinic' });
    expect(clinic.jar.get('th-clinician')).toBeTruthy();

    await clinic.form('/clinic?/create', desk.actions.create, {});
    const list = (await clinic.send('/clinic', desk.load)).body as { visits: { id: string; status: string }[] };
    const id = list.visits[0]!.id;
    expect(list.visits[0]!.status).toBe('open');

    const arrived = await patient.json(`/api/visits/${id}/check-in`, checkIn.POST, 'POST', { name: 'Ana' }, { id });
    expect(arrived).toMatchObject({ status: 200, body: { status: 'waiting' } });
    expect(patient.jar.get('th-patient')).toBeTruthy();
    expect((await patient.json(`/api/visits/${id}/token`, patientToken.POST, 'POST', undefined, { id })).status).toBe(403);
    expect((await stranger.json(`/api/visits/${id}/check-in`, checkIn.POST, 'POST', { name: 'Mallory' }, { id })).status).toBe(409);

    // The patient cannot admit themselves, nor get the clinician's token.
    expect((await patient.form('/clinic?/admit', desk.actions.admit, { id })).status).toBe(401);
    expect((await patient.json(`/api/clinic/visits/${id}/token`, clinicianToken.POST, 'POST', undefined, { id })).status).toBe(401);
    expect(await clinic.form('/clinic?/admit', desk.actions.admit, { id })).toMatchObject({ status: 303, location: `/clinic/visit/${id}` });
    expect((await patient.json(`/api/visits/${id}/status`, status.GET, 'GET', undefined, { id })).body).toEqual({ status: 'admitted' });

    const token = await patient.json(`/api/visits/${id}/token`, patientToken.POST, 'POST', undefined, { id });
    const { claims } = decodeToken((token.body as { token: string }).token);
    expect(claims.room).toBe(`visit-${id.slice(0, 10)}`);
    expect(claims.sub).toMatch(/^patient-/);
    expect(claims.grants?.message).toBe(true);
    const theirs = await clinic.json(`/api/clinic/visits/${id}/token`, clinicianToken.POST, 'POST', undefined, { id });
    const c = decodeToken((theirs.body as { token: string }).token).claims;
    expect(c.room).toBe(claims.room);
    expect(c.sub).toMatch(/^clinician-/);
  });

  test('made-up ids and forged cookies are refused', async () => {
    const someone = new Browser();
    const id = 'abcdefghjk-000000000000';
    expect((await someone.json(`/api/visits/${id}/check-in`, checkIn.POST, 'POST', { name: 'Ana' }, { id })).status).toBe(404);
    someone.jar.set('th-clinician', 'eyJ4IjoxfQ.forged');
    expect((await someone.send('/clinic', desk.load)).status).toBe(401);
  });

  test('a webhook without the signing secret set is refused', async () => {
    const res = await webhook.POST({ request: new Request('http://localhost/', { method: 'POST', body: '{"id":"evt_1","type":"room.started"}' }) } as never);
    expect(res.status).toBe(500);
  });

  test('one address gets 429 after 120 API requests a minute', async () => {
    const busy = new Browser();
    let last = 0;
    for (let i = 0; i < 125; i++) last = (await busy.json('/api/visits/x/status', status.GET, 'GET', undefined, { id: 'x' })).status;
    expect(last).toBe(429);
  });
});
