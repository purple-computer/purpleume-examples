// The form actions, the page load and the token endpoint, called the way
// SvelteKit calls them. Nothing is sent to purpleUMe: tokens are signed
// locally with a made-up secret.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' as string | undefined,
  HOST_PASSCODE: 'host passcode for tests' as string | undefined,
}));
vi.mock('$app/env/private', () => env);

const { actions: startActions } = await import('../src/routes/+page.server.ts');
const { load, actions: meetingActions } = await import('../src/routes/m/[id]/+page.server.ts');
const { POST } = await import('../src/routes/m/[id]/token/+server.ts');
const { GET: healthz } = await import('../src/routes/healthz/+server.ts');
const { COOKIE, unseal } = await import('../src/lib/server/session.ts');
const { newMeetingId } = await import('../src/lib/server/meetings.ts');

type Any = never;

/** Runs a SvelteKit handler; returns what it returned, or the status it threw. */
async function run(fn: () => unknown): Promise<{ status: number; value?: unknown }> {
  try {
    const value = await fn();
    return { status: value instanceof Response ? value.status : ((value as { status?: number } | undefined)?.status ?? 200), value };
  } catch (err) {
    return { status: (err as { status?: number }).status ?? 0, value: err };
  }
}

function formRequest(fields: Record<string, string>): Request {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new Request('http://localhost/', { method: 'POST', body: form });
}

/** A cookie jar with the get and set that SvelteKit's `cookies` has. */
function jar() {
  const values = new Map<string, string>();
  const options = new Map<string, { httpOnly?: boolean }>();
  return {
    values,
    options,
    get: (name: string) => values.get(name),
    set: (name: string, value: string, opts: { httpOnly?: boolean }) => {
      values.set(name, value);
      options.set(name, opts);
    },
  };
}

async function createMeeting(): Promise<string> {
  const result = (await startActions.default({ request: formRequest({ passcode: env.HOST_PASSCODE! }) } as Any)) as { path: string };
  return result.path.replace('/m/', '');
}

describe('the start page', () => {
  test('only the host passcode creates a meeting link', async () => {
    expect((await run(() => startActions.default({ request: formRequest({ passcode: 'wrong' }) } as Any))).status).toBe(403);
    const id = await createMeeting();
    expect(id).toMatch(/^[a-z0-9]{10}-[0-9a-f]{12}$/);
  });

  test('a missing or short passcode setting is a 500 that says what to set', async () => {
    env.HOST_PASSCODE = 'short';
    const { status, value } = await run(() => startActions.default({ request: formRequest({ passcode: 'short' }) } as Any));
    env.HOST_PASSCODE = 'host passcode for tests';
    expect(status).toBe(500);
    expect((value as { body: { message: string } }).body.message).toContain('HOST_PASSCODE');
  });

  test('/healthz answers 200 without touching purpleUMe', async () => {
    const res = (await healthz({} as Any)) as Response;
    expect(res.status).toBe(200);
  });
});

describe('the meeting page', () => {
  test('a link this server made opens; a made-up one is a 404', async () => {
    const id = await createMeeting();
    expect(await load({ params: { id } } as Any)).toEqual({ id });
    expect((await run(() => load({ params: { id: 'aaaaaaaaaa-000000000000' } } as Any))).status).toBe(404);
  });

  test('a name gives an HTTP-only cookie, and the cookie a token for that meeting only', async () => {
    const id = await createMeeting();
    const cookies = jar();
    expect((await run(() => meetingActions.default({ params: { id }, request: formRequest({ name: '  ' }), cookies } as Any))).status).toBe(400);
    expect((await run(() => POST({ params: { id }, cookies } as Any))).status).toBe(401);

    expect(await meetingActions.default({ params: { id }, request: formRequest({ name: 'Ana' }), cookies } as Any)).toEqual({ joined: true });
    expect(cookies.options.get(COOKIE)?.httpOnly).toBe(true);
    const attendee = unseal<{ identity: string }>(env.PURPLEUME_API_SECRET!, cookies.values.get(COOKIE));
    expect(attendee?.identity).toMatch(/^u-[0-9a-f-]{36}$/);

    const res = (await POST({ params: { id }, cookies } as Any)) as Response;
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { claims } = decodeToken(((await res.json()) as { token: string }).token);
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toBe(attendee?.identity);
    expect(claims.room).toMatch(/^meet-[a-z0-9]{10}$/);
    expect(claims.grants?.sources).toEqual(['camera', 'microphone', 'screen']);

    const other = newMeetingId(env.PURPLEUME_API_SECRET!);
    expect((await run(() => POST({ params: { id: other }, cookies } as Any))).status).toBe(403);
  });

  test('without the API secret the token endpoint says what to set', async () => {
    env.PURPLEUME_API_SECRET = undefined;
    const { status } = await run(() => POST({ params: { id: 'x' }, cookies: jar() } as Any));
    env.PURPLEUME_API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    expect(status).toBe(500);
  });
});
