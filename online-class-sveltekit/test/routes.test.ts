// The form actions, the page loads and the API routes, called the way
// SvelteKit calls them, with the in-memory store. Nothing is sent to
// purpleUMe: tokens are signed locally with a made-up secret.
import { decodeToken } from '@purpleume/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  TEACHER_PASSCODE: 'teacher passcode for tests' as string | undefined,
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
}));
vi.mock('$app/env/private', () => env);

const home = await import('../src/routes/+page.server.ts');
const classPage = await import('../src/routes/class/+page.server.ts');
const { POST: token } = await import('../src/routes/api/token/+server.ts');
const { POST: speak } = await import('../src/routes/api/speak/+server.ts');
const { POST: end } = await import('../src/routes/api/end/+server.ts');
const { POST: leave } = await import('../src/routes/api/leave/+server.ts');
const { GET: me } = await import('../src/routes/api/me/+server.ts');
const { GET: healthz } = await import('../src/routes/healthz/+server.ts');

type Any = never;

/** A browser: a cookie jar and a made-up IP address, for the request limits. */
function browser(ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`) {
  const values = new Map<string, string>();
  const options = new Map<string, { httpOnly?: boolean }>();
  const cookies = {
    get: (name: string) => values.get(name),
    set: (name: string, value: string, opts: { httpOnly?: boolean }) => {
      values.set(name, value);
      options.set(name, opts);
    },
    delete: (name: string) => void values.delete(name),
  };
  const event = (request: Request, url = 'http://localhost/') => ({ request, cookies, url: new URL(url), getClientAddress: () => ip }) as Any;
  return { cookies, values, options, event };
}

function form(fields: Record<string, string>): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request('http://localhost/', { method: 'POST', body });
}

function json(body?: unknown, method = 'POST'): Request {
  return new Request('http://localhost/api', { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Runs a handler; returns its status (also for a thrown redirect or error) and its value. */
async function run(fn: () => unknown): Promise<{ status: number; value?: unknown; location?: string }> {
  try {
    const value = await fn();
    if (value instanceof Response) return { status: value.status, value };
    return { status: (value as { status?: number } | undefined)?.status ?? 200, value };
  } catch (err) {
    const e = err as { status?: number; location?: string };
    return { status: e.status ?? 0, value: err, location: e.location };
  }
}

async function startClass() {
  const t = browser();
  const r = await run(() => home.actions.teacher(t.event(form({ passcode: env.TEACHER_PASSCODE! }))));
  expect(r).toMatchObject({ status: 303, location: '/class' });
  const page = (await classPage.load(t.event(json(undefined, 'GET')))) as { role: string; code: string };
  return { teacher: t, code: page.code };
}

async function joinAs(code: string, name: string) {
  const s = browser();
  const r = await run(() => home.actions.join(s.event(form({ code: code.toLowerCase(), name }))));
  expect(r).toMatchObject({ status: 303, location: '/class' });
  return s;
}

async function tokenOf(b: ReturnType<typeof browser>) {
  const res = (await token(b.event(json()))) as Response;
  return { status: res.status, body: (await res.json()) as { token?: string; error?: string } };
}

beforeEach(() => {
  env.TEACHER_PASSCODE = 'teacher passcode for tests';
});

describe('starting and joining', () => {
  test('the teacher passcode starts a class; a wrong one is refused', async () => {
    expect((await run(() => home.actions.teacher(browser().event(form({ passcode: 'nope' }))))).status).toBe(401);
    const { teacher, code } = await startClass();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect([...teacher.options.values()][0]?.httpOnly).toBe(true);
    const { claims } = decodeToken((await tokenOf(teacher)).body.token!);
    expect(claims).toMatchObject({ sub: 'teacher', moderation: true });
    expect(claims.grants?.sources).toEqual(['camera', 'microphone', 'screen']);
  });

  test('a short TEACHER_PASSCODE is a 500 that says what to set', async () => {
    env.TEACHER_PASSCODE = 'short';
    const r = await run(() => home.actions.teacher(browser().event(form({ passcode: 'short' }))));
    expect(r.status).toBe(500);
    expect((r.value as { body: { message: string } }).body.message).toContain('TEACHER_PASSCODE');
  });

  test('a student joins with the code and a name, and gets a token that cannot publish', async () => {
    const { code } = await startClass();
    expect((await run(() => home.actions.join(browser().event(form({ code: 'AAAAAA', name: 'Ada' }))))).status).toBe(404);
    expect((await run(() => home.actions.join(browser().event(form({ code, name: '  ' }))))).status).toBe(400);
    const s = await joinAs(code, 'Ada');
    expect(await classPage.load(s.event(json(undefined, 'GET')))).toEqual({ role: 'student', code, name: 'Ada' });
    const { claims } = decodeToken((await tokenOf(s)).body.token!);
    expect(claims.sub).toMatch(/^s-[0-9a-f-]{36}$/);
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
  });

  test('without a session: the class page sends to the forms, no token', async () => {
    const b = browser();
    expect(await run(() => classPage.load(b.event(json(undefined, 'GET'))))).toMatchObject({ status: 303, location: '/' });
    expect((await tokenOf(b)).status).toBe(404);
    expect(await (((await me(b.event(json(undefined, 'GET')))) as Response).json())).toEqual({ role: null });
  });

  test('the forms page goes back into the class after a reload, and fills in the code from a link', async () => {
    const { teacher, code } = await startClass();
    expect(await run(() => home.load(teacher.event(json(undefined, 'GET'))))).toMatchObject({ status: 303, location: '/class' });
    expect(await home.load(browser().event(json(undefined, 'GET'), `http://localhost/?code=${code.toLowerCase()}`))).toEqual({ note: '', code });
    expect(await home.load(browser().event(json(undefined, 'GET'), 'http://localhost/?note=left'))).toMatchObject({ note: 'You left the class.' });
  });
});

describe('the teacher only', () => {
  test('students cannot allow anyone to speak or end the class', async () => {
    const { code } = await startClass();
    const s = await joinAs(code, 'Ada');
    expect((await speak(s.event(json({ identity: 'x', allowed: true })))).status).toBe(403);
    expect((await end(s.event(json()))).status).toBe(403);
  });

  test('allowing a student who is not in this class is a 404, before any call to purpleUMe', async () => {
    const { teacher } = await startClass();
    const res = (await speak(teacher.event(json({ identity: 's-someone-else', allowed: true })))) as Response;
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'no such student in this class' });
  });
});

describe('leaving and limits', () => {
  test('a student who leaves has no session any more', async () => {
    const { code } = await startClass();
    const s = await joinAs(code, 'Ada');
    expect((await leave(s.event(json()))).status).toBe(204);
    expect((await tokenOf(s)).status).toBe(404);
  });

  test('starting a class allows 10 tries in 10 minutes per IP address', async () => {
    const b = browser('198.51.100.7');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await run(() => home.actions.teacher(b.event(form({ passcode: 'wrong' }))))).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  test('/healthz answers without touching purpleUMe', async () => {
    expect(((await healthz({} as Any)) as Response).status).toBe(200);
  });
});
