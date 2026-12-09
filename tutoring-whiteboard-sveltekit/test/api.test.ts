// The two +server.ts routes, called as SvelteKit calls them. No request goes
// to purpleUMe: tokens are signed locally with a made-up secret.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  TUTOR_PASSCODE: 'tutor passcode for tests' as string | undefined,
}));
vi.mock('$app/env/private', () => ({
  get PURPLEUME_API_SECRET() {
    return env.PURPLEUME_API_SECRET;
  },
  get TUTOR_PASSCODE() {
    return env.TUTOR_PASSCODE;
  },
}));

const lessonRoute = await import('../src/routes/api/lesson/+server.ts');
const tokenRoute = await import('../src/routes/api/token/+server.ts');
const { GET: health } = await import('../src/routes/healthz/+server.ts');

// Called with only what the routes read: the request and the client's address.
type Handler = (event: never) => Response | Promise<Response>;
let ip = 0;
async function post(handler: Handler, body: unknown, address = `198.51.100.${++ip % 250}`) {
  const request = new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await handler({ request, getClientAddress: () => address } as never);
  return { status: res.status, body: (await res.json()) as Record<string, string>, cache: res.headers.get('cache-control') };
}

describe('routes', () => {
  test('the health check answers without touching purpleUMe', async () => {
    const res = await health({} as Parameters<typeof health>[0]);
    expect(await res.text()).toBe('ok');
  });

  test('the tutor opens a lesson, and each link gives a token for its room and role', async () => {
    expect((await post(lessonRoute.POST, { passcode: 'wrong' })).status).toBe(403);
    const lesson = await post(lessonRoute.POST, { passcode: env.TUTOR_PASSCODE });
    expect(lesson.status).toBe(200);
    expect(lesson.cache).toBe('no-store');
    const tutor = await post(tokenRoute.POST, { link: lesson.body.tutor, name: 'Tia' });
    const student = await post(tokenRoute.POST, { link: lesson.body.student, name: 'Sam' });
    const tc = decodeToken(tutor.body.token!).claims;
    const sc = decodeToken(student.body.token!).claims;
    expect(tc.room).toBe(lesson.body.room);
    expect(sc.room).toBe(lesson.body.room);
    expect(tc.sub).toMatch(/^tutor-/);
    expect(sc.sub).toMatch(/^student-/);
    expect(sc.grants?.message).toBe(true);
    // A tampered link is refused.
    expect((await post(tokenRoute.POST, { link: lesson.body.student!.replace('.student.', '.tutor.'), name: 'Sam' })).status).toBe(403);
  });

  test('without the secret the routes say what to set', async () => {
    env.PURPLEUME_API_SECRET = undefined;
    try {
      const res = await post(tokenRoute.POST, { link: 'x', name: 'Sam' });
      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/PURPLEUME_API_SECRET/);
    } finally {
      env.PURPLEUME_API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    }
  });

  test('one address gets 429 after the limit', async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await post(lessonRoute.POST, { passcode: 'wrong' }, '203.0.113.9')).status;
    expect(last).toBe(429);
  });
});
