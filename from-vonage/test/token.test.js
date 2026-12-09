// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.MODERATOR_PASSCODE = 'moderator passcode for tests';
const { POST, parse } = await import('../api/token.js');
const { identityOf, isModerator, allow, LIMIT, roomForAppointment } = await import('../api/_lib.js');

let n = 0;
const call = async (body) => {
  const res = await POST(new Request('http://localhost/api/token', { method: 'POST', headers: { 'x-forwarded-for': `198.51.100.${++n}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

describe('POST /api/token', () => {
  test('no session to create: the room is named after the appointment', async () => {
    const { status, body } = await call({ appointment: '812', name: 'Patient', role: 'publisher' });
    expect(status).toBe(200);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('appt-812');
    expect(body.room).toBe('appt-812');
    expect(claims.sub).toMatch(/^user-[0-9a-f-]{36}$/);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
    expect(JSON.parse(claims.metadata)).toEqual({ role: 'publisher' });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(body.moderatorProof).toBeUndefined();
    expect(identityOf('appt-812', body.seat)).toBe(claims.sub);
  });

  test('subscriber: publish false, still sends messages (signals)', async () => {
    const { body } = await call({ appointment: '812', name: 'Observer', role: 'subscriber' });
    expect(decodeToken(body.token).claims.grants).toEqual({ publish: false, subscribe: true, message: true });
  });

  test('moderator: only with the passcode, and with a proof for /api/mute', async () => {
    expect((await call({ appointment: '812', name: 'Dr', role: 'moderator' })).status).toBe(403);
    expect((await call({ appointment: '812', name: 'Dr', role: 'moderator', passcode: 'nope' })).status).toBe(403);
    const { body } = await call({ appointment: '812', name: 'Dr', role: 'moderator', passcode: process.env.MODERATOR_PASSCODE });
    expect(JSON.parse(decodeToken(body.token).claims.metadata).role).toBe('moderator');
    expect(isModerator('appt-812', body.identity, body.moderatorProof)).toBe(true);
    expect(isModerator('appt-813', body.identity, body.moderatorProof)).toBe(false);
  });

  test('a seat brings back the same identity, for its appointment only', async () => {
    const first = (await call({ appointment: '812', name: 'Patient', role: 'publisher' })).body;
    const again = (await call({ appointment: '812', name: 'Patient', role: 'publisher', seat: first.seat })).body;
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect((await call({ appointment: '813', name: 'Patient', role: 'publisher', seat: first.seat })).status).toBe(400);
  });

  test('appointment, name and role are checked', () => {
    expect(parse({ appointment: '', name: 'x', role: 'publisher' }).error).toBeTruthy();
    expect(parse({ appointment: '../admin', name: 'x', role: 'publisher' }).error).toBeTruthy();
    expect(parse({ appointment: '1'.repeat(41), name: 'x', role: 'publisher' }).error).toBeTruthy();
    expect(parse({ appointment: '812', name: '', role: 'publisher' }).error).toBeTruthy();
    expect(parse({ appointment: '812', name: 'x', role: 'admin' }).error).toBeTruthy();
    expect(parse({ appointment: '812', name: 'x', role: 'toString' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
    expect(roomForAppointment(' 812 ')).toBe('appt-812');
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
