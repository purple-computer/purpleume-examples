// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { decodeToken, signWebhook } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.AGENT_PASSCODE = 'agent passcode 2026';
const WHSEC = 'whsec_test_0123456789abcdef0123456789abcdef';
process.env.PURPLEUME_WEBHOOK_SECRET = WHSEC;
const PASS = 'agent passcode 2026';

const session = await import('../api/session.js');
const join = await import('../api/join.js');
const token = await import('../api/token.js');
const notes = await import('../api/notes.js');
const webhooks = await import('../api/webhooks.js');
const { MemoryStore, useStore, CODE_SECONDS } = await import('../api/_store.js');
const { AGENT_GRANTS, CUSTOMER_GRANTS } = await import('../api/_tokens.js');
const { allow, LIMIT, passcodeOk } = await import('../api/_lib.js');

let n = 0;
function request(path, body, ip = `198.51.100.${++n % 250}`) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
const call = async (fn, path, body) => {
  const res = await fn.POST(request(path, body));
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};
const open = () => call(session, '/api/session', { passcode: PASS, ticket: 't-1042', name: 'Mika' });

beforeEach(() => useStore(new MemoryStore()));
afterEach(() => vi.restoreAllMocks());

describe('POST /api/session', () => {
  test('an agent gets a six-digit code and a token that talks and may send the pointer', async () => {
    const { status, body } = await open();
    expect(status).toBe(200);
    expect(body.code).toMatch(/^\d{6}$/);
    expect(body.expiresIn).toBe(CODE_SECONDS);
    expect(body.ticket).toBe('T-1042');
    expect(body.room).toMatch(/^ticket-t-1042-[0-9a-f]{12}$/);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe(body.room);
    expect(claims.sub).toMatch(/^agent-[0-9a-f-]{36}$/);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['microphone'], message: true });
    expect(claims.grants).toEqual(AGENT_GRANTS);
  });

  test('the passcode, the ticket and the name are checked', async () => {
    expect((await call(session, '/api/session', { passcode: 'guess', ticket: 'T-1', name: 'Mika' })).status).toBe(403);
    expect((await call(session, '/api/session', { ticket: 'T-1', name: 'Mika' })).status).toBe(403);
    expect((await call(session, '/api/session', { passcode: PASS, ticket: 'T 1', name: 'Mika' })).status).toBe(400);
    expect((await call(session, '/api/session', { passcode: PASS, ticket: 'T-1', name: '' })).status).toBe(400);
  });

  test('without AGENT_PASSCODE (or a short one) nobody is an agent', () => {
    const saved = process.env.AGENT_PASSCODE;
    try {
      delete process.env.AGENT_PASSCODE;
      expect(passcodeOk('')).toBe(false);
      process.env.AGENT_PASSCODE = 'short';
      expect(passcodeOk('short')).toBe(false);
    } finally {
      process.env.AGENT_PASSCODE = saved;
    }
  });
});

describe('POST /api/join', () => {
  test("the code brings the customer into the agent's room: screen and microphone, no messages", async () => {
    const agent = (await open()).body;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { status, body } = await call(join, '/api/join', { code: agent.code.replace(/(\d{3})/, '$1 '), name: 'Kenji' });
    expect(status).toBe(200);
    expect(body.room).toBe(agent.room);
    expect(body.agentName).toBe('Mika');
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^customer-/);
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['screen', 'microphone'], message: false });
    expect(claims.grants).toEqual(CUSTOMER_GRANTS);
  });

  test('a code works once', async () => {
    const agent = (await open()).body;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await call(join, '/api/join', { code: agent.code, name: 'Kenji' })).status).toBe(200);
    expect((await call(join, '/api/join', { code: agent.code, name: 'Someone' })).status).toBe(404);
  });

  test('a wrong or malformed code is refused', async () => {
    const agent = (await open()).body;
    expect((await call(join, '/api/join', { code: '12345', name: 'Kenji' })).status).toBe(400);
    expect((await call(join, '/api/join', { code: 'abcdef', name: 'Kenji' })).status).toBe(400);
    const other = agent.code === '000000' ? '000001' : '000000';
    expect((await call(join, '/api/join', { code: other, name: 'Kenji' })).status).toBe(404);
  });

  test('a code expires after CODE_SECONDS', async () => {
    const store = new MemoryStore();
    await store.putCode('123456', { room: 'r' }, 0);
    expect(await store.claimCode('123456', CODE_SECONDS * 1000 + 1)).toBeNull();
    await store.putCode('654321', { room: 'r' }, 0);
    expect(await store.putCode('654321', { room: 'other' }, 1000)).toBe(false);
    expect(await store.claimCode('654321', 1000)).toEqual({ room: 'r' });
  });
});

describe('POST /api/token', () => {
  test('a seat brings back the same identity and role, in its own room only', async () => {
    const agent = (await open()).body;
    const again = await call(token, '/api/token', { room: agent.room, seat: agent.seat, name: 'Mika' });
    const { claims } = decodeToken(again.body.token);
    expect(claims.sub).toBe(agent.identity);
    expect(claims.grants).toEqual(AGENT_GRANTS);
    expect((await call(token, '/api/token', { room: 'ticket-t-1-000000000000', seat: agent.seat, name: 'Mika' })).status).toBe(400);
    expect((await call(token, '/api/token', { room: agent.room, seat: `${agent.identity}.forged`, name: 'Mika' })).status).toBe(400);
  });
});

describe('POST /api/webhooks and /api/notes', () => {
  let i = 0;
  const finished = (room, usage = { durationSeconds: 754, peakParticipants: 2 }) => ({
    id: `evt_test${++i}`, type: 'room.finished', created: 1797000000, region: 'global', project: 'prj_test', apiVersion: '2026-11-15', data: { room: { name: room, sid: 'rm_1' }, usage },
  });
  function delivery(event, { secret = WHSEC, raw } = {}) {
    const body = raw ?? JSON.stringify(event);
    return new Request('http://localhost/api/webhooks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'purpleume-signature': signWebhook(raw ? JSON.stringify(event) : body, secret, Math.floor(Date.now() / 1000)) },
      body,
    });
  }

  test("room.finished writes a note on the session's ticket, once", async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const e = finished('ticket-t-1042-0123456789ab');
    expect((await webhooks.POST(delivery(e))).status).toBe(204);
    expect((await webhooks.POST(delivery(e))).status).toBe(204); // a repeat
    const { body } = await call(notes, '/api/notes', { passcode: PASS, ticket: 'T-1042' });
    expect(body.notes).toEqual([
      { at: new Date(1797000000 * 1000).toISOString(), room: 'ticket-t-1042-0123456789ab', durationSeconds: 754, peakParticipants: 2, text: 'Screen share session ended after 13 min, 2 people.' },
    ]);
  });

  test('other rooms and other events are ignored', async () => {
    expect(webhooks.noteOf(finished('weekly-review'))).toBeNull();
    expect(webhooks.noteOf({ ...finished('ticket-t-1-0123456789ab'), type: 'room.started' })).toBeNull();
    expect(webhooks.ticketOf('ticket-t-1042-0123456789ab')).toBe('T-1042');
    expect(webhooks.noteOf(finished('ticket-t-1-0123456789ab', { durationSeconds: 17 })).note.text).toBe('Screen share session ended after 17 s.');
  });

  test('a wrong signature or a changed body is refused', async () => {
    const e = finished('ticket-t-1042-0123456789ab');
    expect((await webhooks.POST(delivery(e, { secret: 'whsec_other_0123456789abcdef0123456789ab' }))).status).toBe(400);
    expect((await webhooks.POST(delivery(e, { raw: JSON.stringify({ ...e, id: 'evt_changed' }) }))).status).toBe(400);
  });

  test('notes are for agents only', async () => {
    expect((await call(notes, '/api/notes', { ticket: 'T-1042' })).status).toBe(403);
  });
});

test('each IP address gets LIMIT requests a minute', () => {
  const ip = '203.0.113.9';
  for (let k = 0; k < LIMIT; k++) expect(allow(ip, 0)).toBe(true);
  expect(allow(ip, 0)).toBe(false);
  expect(allow(ip, 60_001)).toBe(true);
});
