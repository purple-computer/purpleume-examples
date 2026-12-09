// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// Made-up values of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.KIOSK_SECRET = 'kiosk secret for the tests 0123';
process.env.FAMILY_PASSCODE = 'family passcode 42';
const kiosk = await import('../api/kiosk.js');
const call = await import('../api/call.js');
const { MemoryStore, setStore } = await import('../api/_store.js');
const { RING_SECONDS } = await import('../api/_calls.js');
const { identityOf, seatFor } = await import('../api/_lib.js');

let n = 0;
function post(fn, body, headers = {}) {
  return fn.POST(
    new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n % 250}`, ...headers },
      body: JSON.stringify(body),
    }),
  );
}
const asKiosk = (body, secret = process.env.KIOSK_SECRET) => post(kiosk, body, { authorization: `Bearer ${secret}` });
const asFamily = (body) => post(call, body);
const json = async (res) => ({ status: res.status, body: await res.json() });

async function ringKiosk(name = 'Ana') {
  const r = await json(await asFamily({ action: 'start', passcode: 'family passcode 42', name }));
  expect(r.status).toBe(200);
  return r.body;
}

beforeEach(() => setStore(new MemoryStore()));
afterEach(() => vi.useRealTimers());

describe('the family side', () => {
  test('a call: the caller gets a token for a new room and a seat', async () => {
    const c = await ringKiosk();
    const { claims } = decodeToken(c.token);
    expect(claims.room).toBe(`kiosk-call-${c.callId}`);
    expect(claims.sub).toMatch(/^family-[0-9a-f-]{36}$/);
    expect(claims.name).toBe('Ana');
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
    expect(claims.maxResolution).toBe('720p');
    expect(identityOf(c.callId, c.seat)).toBe(claims.sub);
    expect(c.ringSeconds).toBe(RING_SECONDS);
  });

  test('a wrong passcode is refused, and too many wrong ones are slowed down', async () => {
    const tries = [];
    for (let i = 0; i < 12; i++) {
      const res = await call.POST(new Request('http://localhost/api/call', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ action: 'start', passcode: 'guess', name: 'X' }) }));
      tries.push(res.status);
    }
    expect(tries.slice(0, 10).every((s) => s === 403)).toBe(true);
    expect(tries.slice(10)).toEqual([429, 429]);
  });

  test('one call rings at a time', async () => {
    await ringKiosk('Ana');
    const second = await json(await asFamily({ action: 'start', passcode: 'family passcode 42', name: 'Ben' }));
    expect(second.status).toBe(409);
  });

  test('status, token and cancel need the seat of that call', async () => {
    const c = await ringKiosk();
    expect((await json(await asFamily({ action: 'status', callId: c.callId, seat: c.seat }))).body).toEqual({ state: 'ringing' });
    const other = seatFor('0000000000000000', 'family-00000000-0000-4000-8000-000000000001');
    expect((await asFamily({ action: 'status', callId: c.callId, seat: other })).status).toBe(403);
    expect((await asFamily({ action: 'token', callId: c.callId })).status).toBe(403);
    const fresh = await json(await asFamily({ action: 'token', callId: c.callId, seat: c.seat }));
    expect(decodeToken(fresh.body.token).claims.sub).toBe(identityOf(c.callId, c.seat));
    expect((await json(await asFamily({ action: 'cancel', callId: c.callId, seat: c.seat }))).body.state).toBe('cancelled');
    expect((await asKiosk({ action: 'poll' })).status).toBe(200);
    expect((await json(await asKiosk({ action: 'poll' }))).body.ring).toBeNull();
    expect((await asFamily({ action: 'token', callId: c.callId, seat: c.seat })).status).toBe(410);
  });

  test('is the kiosk on: seen within 30 seconds', async () => {
    const off = await json(await asFamily({ action: 'online', passcode: 'family passcode 42' }));
    expect(off.body).toEqual({ online: false, lastSeen: null });
    await asKiosk({ action: 'poll' });
    expect((await json(await asFamily({ action: 'online', passcode: 'family passcode 42' }))).body.online).toBe(true);
    expect((await asFamily({ action: 'online', passcode: 'nope' })).status).toBe(403);
  });
});

describe('the kiosk side', () => {
  test('only the kiosk secret polls and answers', async () => {
    expect((await asKiosk({ action: 'poll' }, 'not the kiosk secret at all 000')).status).toBe(401);
    expect((await post(kiosk, { action: 'poll' })).status).toBe(401);
  });

  test('poll shows the ringing call; answer gives the kiosk a token for the same room', async () => {
    const c = await ringKiosk('Ana');
    const { ring } = (await json(await asKiosk({ action: 'poll' }))).body;
    expect(ring).toMatchObject({ callId: c.callId, callerName: 'Ana' });
    const a = await json(await asKiosk({ action: 'answer', callId: c.callId, name: 'Grandma' }));
    expect(a.status).toBe(200);
    const { claims } = decodeToken(a.body.token);
    expect(claims.room).toBe(decodeToken(c.token).claims.room);
    expect(claims.sub).toBe('kiosk');
    expect(claims.name).toBe('Grandma');
    expect(claims.maxResolution).toBe('720p');
    // The ring is over; the caller sees answered; asking again gives a fresh token (reconnects).
    expect((await json(await asKiosk({ action: 'poll', callId: c.callId }))).body.ring).toBeNull();
    expect((await json(await asFamily({ action: 'status', callId: c.callId, seat: c.seat }))).body.state).toBe('answered');
    expect((await asKiosk({ action: 'answer', callId: c.callId, name: 'Grandma' })).status).toBe(200);
    // While the call goes on, nobody else can ring.
    expect((await asFamily({ action: 'start', passcode: 'family passcode 42', name: 'Ben' })).status).toBe(409);
    // The kiosk hangs up: the caller sees ended, and the next call can ring.
    await asKiosk({ action: 'end', callId: c.callId });
    expect((await json(await asFamily({ action: 'status', callId: c.callId, seat: c.seat }))).body.state).toBe('ended');
    await ringKiosk('Ben');
  });

  test('decline: the caller sees declined, and the ring stops', async () => {
    const c = await ringKiosk();
    expect((await json(await asKiosk({ action: 'decline', callId: c.callId }))).body.state).toBe('declined');
    expect((await json(await asFamily({ action: 'status', callId: c.callId, seat: c.seat }))).body.state).toBe('declined');
    expect((await json(await asKiosk({ action: 'poll' }))).body.ring).toBeNull();
    expect((await asKiosk({ action: 'answer', callId: c.callId })).status).toBe(410);
  });

  test('a call nobody answers becomes missed after the ring time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const c = await ringKiosk();
    vi.setSystemTime(new Date(Date.now() + (RING_SECONDS + 1) * 1000));
    expect((await json(await asKiosk({ action: 'poll' }))).body.ring).toBeNull();
    expect((await json(await asFamily({ action: 'status', callId: c.callId, seat: c.seat }))).body.state).toBe('missed');
    expect((await asKiosk({ action: 'answer', callId: c.callId })).status).toBe(410);
  });

  test('bad actions and call ids are refused', async () => {
    expect((await asKiosk({ action: 'reboot' })).status).toBe(400);
    expect((await asKiosk({ action: 'answer', callId: '../x' })).status).toBe(400);
  });

  test('missing settings answer 500 with what to set', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const saved = process.env.KIOSK_SECRET;
    process.env.KIOSK_SECRET = 'short';
    try {
      const r = await json(await asKiosk({ action: 'poll' }, 'short'));
      expect(r.status).toBe(500);
      expect(r.body.error).toMatch(/KIOSK_SECRET/);
    } finally {
      process.env.KIOSK_SECRET = saved;
      vi.restoreAllMocks();
    }
  });
});
