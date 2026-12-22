// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const session = (await import('../api/session.js')).POST;
const { POST: token, GRANTS } = await import('../api/token.js');
const { LIMIT, allow, sessionCookie, userOf } = await import('../api/_lib.js');

let n = 0;
function request(path, body, cookie = '', url = 'http://localhost') {
  return new Request(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}`, cookie },
    body: JSON.stringify(body),
  });
}
const signIn = async (name, cookie) => {
  const res = await session(request('/api/session', { name }, cookie));
  return { cookie: res.headers.get('set-cookie').split(';')[0], user: await res.json() };
};

describe('POST /api/token', () => {
  test('needs a signed-in user', async () => {
    expect((await token(request('/api/token', { room: 'standup' }))).status).toBe(401);
    expect((await token(request('/api/token', { room: 'standup' }, 'demo_session=e30.forged'))).status).toBe(401);
  });

  test('the identity is the signed-in user, not something in the request', async () => {
    const { cookie, user } = await signIn('Ana');
    const res = await token(request('/api/token', { room: 'Standup', identity: 'someone-else' }, cookie));
    expect(res.status).toBe(200);
    const { claims } = decodeToken((await res.json()).token);
    expect(claims).toMatchObject({ room: 'standup', sub: user.id, name: 'Ana', grants: GRANTS.attendee });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
  });

  test('a reconnect gets a token for the same identity', async () => {
    const { cookie, user } = await signIn('Ana');
    expect((await signIn('Ana B', cookie)).user.id).toBe(user.id);
  });

  test('the room name is checked', async () => {
    const { cookie } = await signIn('Ana');
    expect((await token(request('/api/token', { room: '../admin' }, cookie))).status).toBe(400);
    expect((await token(request('/api/token', null, cookie))).status).toBe(400);
  });
});

describe('the stand-in sign-in', () => {
  test('names are checked, and the cookie is Secure on HTTPS', async () => {
    expect((await session(request('/api/session', { name: '' }))).status).toBe(400);
    expect((await session(request('/api/session', { name: 'a\nb' }))).status).toBe(400);
    expect((await session(request('/api/session', { name: 'Ana' }, '', 'https://example.test'))).headers.get('set-cookie')).toMatch(/HttpOnly.*Secure/);
  });

  test('the cookie ends after 8 hours', () => {
    const cookie = sessionCookie({ id: 'user-1', name: 'Ana' }, false, 0).split(';')[0];
    const req = request('/', {}, cookie);
    expect(userOf(req, 1000)).toEqual({ id: 'user-1', name: 'Ana' });
    expect(userOf(req, 8 * 3600 * 1000 + 1)).toBeNull();
  });

  test('each IP address gets LIMIT requests a minute', () => {
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', 1000)).toBe(true);
    expect(allow('192.0.2.78', 1000)).toBe(false);
    expect(allow('192.0.2.78', 61_001)).toBe(true);
  });
});
