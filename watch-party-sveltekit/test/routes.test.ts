// The +server.ts routes, called as SvelteKit calls them: the settings they
// need, the passcode, and a token only for the room inside a valid invite.
import { decodeToken } from '@purpleume/server';
import { describe, expect, test, vi } from 'vitest';

const env = vi.hoisted(() => ({
  PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}` as string | undefined,
  HOST_PASSCODE: 'host passcode 1234' as string | undefined,
}));
vi.mock('$app/env/private', () => env);

const party = await import('../src/routes/api/party/+server.ts');
const token = await import('../src/routes/api/token/+server.ts');

type Handler = (event: never) => Response | Promise<Response>;
let address = 0;

/** Sends a JSON POST from its own address, so that the request limit does not get in the way. */
async function post(handler: Handler, body: unknown) {
  const ip = `192.0.2.${++address}`;
  const request = new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await handler({ request, getClientAddress: () => ip } as never);
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
}

describe('POST /api/party and POST /api/token', () => {
  test('a host starts a party, and a friend with the invite gets a token for its room', async () => {
    expect((await post(party.POST, { passcode: 'wrong passcode', video: 'https://media.example.com/film.mp4' })).status).toBe(403);
    const started = await post(party.POST, { passcode: env.HOST_PASSCODE, video: 'https://media.example.com/film.mp4' });
    expect(started).toMatchObject({ status: 200, cache: 'no-store' });
    const joined = await post(token.POST, { invite: started.body.invite, name: 'Ana' });
    expect(joined.status).toBe(200);
    expect(joined.body).toMatchObject({ room: started.body.room, video: 'https://media.example.com/film.mp4' });
    expect(decodeToken(joined.body.token).claims.room).toBe(started.body.room);
    const again = await post(token.POST, { invite: started.body.invite, name: 'Ana', seat: joined.body.seat });
    expect(decodeToken(again.body.token).claims.sub).toBe(joined.body.identity);
    expect((await post(token.POST, { invite: 'made-up.invite', name: 'Ana' })).status).toBe(403);
  });

  test('missing settings answer 500 and say what to set', async () => {
    env.HOST_PASSCODE = 'short';
    try {
      expect(await post(party.POST, { passcode: 'short', video: 'https://media.example.com/film.mp4' })).toMatchObject({ status: 500, body: { error: expect.stringContaining('HOST_PASSCODE') } });
    } finally {
      env.HOST_PASSCODE = 'host passcode 1234';
    }
    const secret = env.PURPLEUME_API_SECRET;
    env.PURPLEUME_API_SECRET = undefined;
    try {
      expect(await post(token.POST, { invite: 'x', name: 'Ana' })).toMatchObject({ status: 500, body: { error: expect.stringContaining('PURPLEUME_API_SECRET') } });
    } finally {
      env.PURPLEUME_API_SECRET = secret;
    }
  });

  test('one address is limited to 30 requests a minute', async () => {
    const request = () => new Request('http://localhost/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await token.POST({ request: request(), getClientAddress: () => '198.51.100.9' } as never)).status);
    expect(statuses.slice(0, 30).every((s) => s === 403)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
