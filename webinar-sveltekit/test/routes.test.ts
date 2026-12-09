// The hook, the join action and the +server.ts routes, called as SvelteKit
// calls them, with a cookie jar per browser: the role comes from the signed
// cookie only, and the routes refuse a visitor who has not joined.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`,
  PRESENTER_PASSCODE: 'stage door 42 open',
  WEBINAR_ROOM: 'webinar-routes-test',
  PURPLEUME_WEBHOOK_SECRET: undefined,
  // No Redis: the stage and the votes are in memory, as on your computer.
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  KV_REST_API_URL: undefined,
  KV_REST_API_TOKEN: undefined,
  VERCEL: undefined,
}));
vi.mock('$app/env/private', () => env);
vi.mock('$app/env', () => ({ dev: true }));

const { handle } = await import('../src/hooks.server.ts');
const page = await import('../src/routes/+page.server.ts');
const token = await import('../src/routes/api/token/+server.ts');
const stage = await import('../src/routes/api/stage/+server.ts');
const attendance = await import('../src/routes/api/attendance/+server.ts');
const webhook = await import('../src/routes/api/webhooks/purpleume/+server.ts');

/** One browser: its cookies, kept between requests like a real one. */
class Browser {
  jar = new Map<string, string>();
  cookies = {
    get: (name: string) => this.jar.get(name),
    set: (name: string, value: string) => void this.jar.set(name, value),
    delete: (name: string) => void this.jar.delete(name),
  };

  /** Runs the hook (the cookie into locals), then `run`. Returns the status and the body, or what was thrown. */
  async send(path: string, run: (event: never) => unknown, init: RequestInit = {}) {
    const url = new URL(path, 'http://localhost');
    const event = { url, params: {}, request: new Request(url, init), cookies: this.cookies, locals: {}, getClientAddress: () => '192.0.2.10' };
    let result: unknown;
    try {
      await handle({ event, resolve: async () => ((result = await run(event as never)), new Response()) } as never);
    } catch (err) {
      const e = err as { status?: number; location?: string };
      return { status: e.status ?? 0, body: null, location: e.location };
    }
    if (result instanceof Response) {
      const text = await result.text();
      return { status: result.status, body: text ? JSON.parse(text) : null };
    }
    const failed = result as { status?: number; data?: unknown } | undefined;
    return { status: failed?.status ?? 200, body: failed?.data ?? result };
  }

  join(fields: Record<string, string>) {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    return this.send('/?/join', page.actions.join, { method: 'POST', body });
  }
}

describe('joining and the token', () => {
  test('without a passcode you attend, with it you present; the token follows the cookie', async () => {
    const attendee = new Browser();
    expect((await attendee.send('/api/token', token.POST, { method: 'POST' })).status).toBe(401);
    expect((await attendee.send('/', page.load)).body).toEqual({ me: null });
    expect(await attendee.join({ name: 'Ann' })).toMatchObject({ status: 303, location: '/' });
    expect((await attendee.send('/', page.load)).body).toEqual({ me: { role: 'attendee', name: 'Ann' } });
    const a = await attendee.send('/api/token', token.POST, { method: 'POST' });
    const { claims } = decodeToken(a.body.token);
    expect(claims).toMatchObject({ room: env.WEBINAR_ROOM, name: 'Ann' });
    expect(claims.sub).toMatch(/^attendee-/);
    expect(claims.grants).toMatchObject({ publish: false, sources: [], message: true });

    const presenter = new Browser();
    expect(await presenter.join({ name: 'Pia', passcode: 'not the passcode' })).toMatchObject({ status: 403, body: { error: 'wrong presenter passcode' } });
    expect(await presenter.join({ name: 'Pia', passcode: env.PRESENTER_PASSCODE })).toMatchObject({ status: 303 });
    const p = decodeToken((await presenter.send('/api/token', token.POST, { method: 'POST' })).body.token).claims;
    expect(p.sub).toMatch(/^presenter-/);
    expect(p.grants?.sources).toEqual(['camera', 'microphone', 'screen']);

    // A changed cookie is no session at all.
    const [k, v] = [...attendee.jar][0]!;
    attendee.jar.set(k, v.replace(/^./, (c) => (c === 'e' ? 'f' : 'e')));
    expect((await attendee.send('/api/token', token.POST, { method: 'POST' })).status).toBe(401);

    expect(await presenter.send('/?/leave', page.actions.leave, { method: 'POST' })).toMatchObject({ status: 303 });
    expect(presenter.jar.size).toBe(0);
  });

  test('attendees cannot approve questions or read the attendance', async () => {
    const attendee = new Browser();
    await attendee.join({ name: 'Ann' });
    const q = { key: 'attendee-a1:q1', text: 'Slides?', asker: 'Ann' };
    expect((await attendee.send('/api/stage', stage.POST, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(q) })).status).toBe(403);
    expect((await attendee.send('/api/attendance', attendance.GET)).status).toBe(403);
    expect((await attendee.send('/api/stage', stage.GET)).body).toEqual({ questions: [] });
  });

  test('without the webhook secret, the webhook route answers 500', async () => {
    const res = await new Browser().send('/api/webhooks/purpleume', webhook.POST, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res).toMatchObject({ status: 500, body: { error: 'webhooks are not set up' } });
  });
});
