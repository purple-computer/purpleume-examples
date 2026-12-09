// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'owner passcode for tests';
const { POST, parse } = await import('../api/token.js');
const { identityOf, isOwner, allow, LIMIT } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const call = async (body) => {
  const res = await POST(request(body));
  return { status: res.status, body: await res.json() };
};

describe('POST /api/token', () => {
  test('a guest: no room to create, a token for the Daily room name, not an owner', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { status, body } = await call({ room: 'Team_Sync-1', name: 'Ben' });
    expect(status).toBe(200);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('Team_Sync-1');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, message: true, sources: ['camera', 'microphone', 'screen'] });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(body.owner).toBe(false);
    expect(body.ownerProof).toBeUndefined();
    expect(body.join).toEqual({ video: true, audio: true });
    expect(identityOf('Team_Sync-1', body.seat)).toBe(claims.sub);
  });

  test('the owner gets a proof for /api/eject; a wrong passcode gets nothing', async () => {
    const { body } = await call({ room: 'team', name: 'Olivia', passcode: process.env.HOST_PASSCODE });
    expect(body.owner).toBe(true);
    expect(isOwner('team', body.identity, body.ownerProof)).toBe(true);
    expect(isOwner('other', body.identity, body.ownerProof)).toBe(false);
    expect(isOwner('team', 'user-someone-else', body.ownerProof)).toBe(false);
    expect((await call({ room: 'team', name: 'Olivia', passcode: 'nope' })).status).toBe(403);
  });

  test('camera off is start_video_off, for the page', async () => {
    expect((await call({ room: 'team', name: 'Ben', cameraOff: true })).body.join).toEqual({ video: false, audio: true });
  });

  test('a seat brings back the same identity, in its own room only', async () => {
    const first = (await call({ room: 'team', name: 'Ben' })).body;
    const again = (await call({ room: 'team', name: 'Ben', seat: first.seat })).body;
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect((await call({ room: 'other', name: 'Ben', seat: first.seat })).status).toBe(400);
  });

  test('room and name are checked', () => {
    expect(parse({ room: '', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'a b', name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'x'.repeat(65), name: 'x' }).error).toBeTruthy();
    expect(parse({ room: 'team', name: '' }).error).toBeTruthy();
    expect(parse({ room: 'team', name: 'a\nb' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
