import { afterEach, describe, expect, test, vi } from 'vitest';

// A made-up secret of the right shape. fetch is replaced in every test, so
// nothing is sent to purpleUMe.
const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PURPLEUME_API_SECRET = SECRET;
const { POST, parse, identityOf, seatFor, allow, LIMIT } = await import('../api/token.ts');

let n = 0;
function request(body: unknown, ip = `198.51.100.${++n}`): Request {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

type Sent = { url: string; auth: string | null; body: Record<string, unknown> };

/** Stands in for POST /v1/tokens: records what was sent and answers like the API. */
function fakeApi(status = 201, answer: unknown = { token: 'tok-from-api', expiresAt: '2030-01-01T00:00:00Z', region: 'global', rtcUrl: 'wss://x' }) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) });
    return Response.json(answer, { status });
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

type Answer = { token: string; seat: string; error?: string };

describe('POST /api/token', () => {
  test('asks POST /v1/tokens for the prefixed room, a server-made identity and camera and microphone only', async () => {
    const sent = fakeApi();
    const res = await POST(request({ room: 'Support-42', name: 'Ana' }));
    expect(res.status).toBe(200);
    const { token, seat } = (await res.json()) as Answer;
    expect(token).toBe('tok-from-api');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://api.purpleume.com/v1/tokens');
    expect(sent[0]!.auth).toBe(`Bearer ${SECRET}`);
    expect(sent[0]!.body).toMatchObject({
      room: 'preact-support-42',
      name: 'Ana',
      ttl: 600,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    expect(sent[0]!.body.identity).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(await identityOf(SECRET, 'preact-support-42', seat)).toBe(sent[0]!.body.identity);
  });

  test('a seat brings back the same identity, in its own room only', async () => {
    const sent = fakeApi();
    const first = (await (await POST(request({ room: 'lobby', name: 'Ana' }))).json()) as Answer;
    await POST(request({ room: 'lobby', name: 'Ana', seat: first.seat }));
    expect(sent[1]!.body.identity).toBe(sent[0]!.body.identity);
    expect((await POST(request({ room: 'other', name: 'Ana', seat: first.seat }))).status).toBe(400);
    expect(sent).toHaveLength(2);
  });

  test('a forged seat is refused before any request to purpleUMe', async () => {
    const sent = fakeApi();
    const forged = `guest-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.not-the-mac`;
    expect(await identityOf(SECRET, 'preact-lobby', forged)).toBeNull();
    expect((await POST(request({ room: 'lobby', name: 'Ana', seat: forged }))).status).toBe(400);
    const other = await seatFor(SECRET, 'preact-elsewhere', `guest-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`);
    expect(await identityOf(SECRET, 'preact-lobby', other)).toBeNull();
    expect(sent).toHaveLength(0);
  });

  test('room and name are checked', () => {
    for (const bad of [{ room: 'ab', name: 'x' }, { room: 'has space', name: 'x' }, { room: '../admin', name: 'x' }, { room: 'lobby', name: '' }, { room: 'lobby', name: 'x'.repeat(41) }, { room: 'lobby', name: 'a\nb' }, null]) {
      expect(parse(bad)).toHaveProperty('error');
    }
    expect(parse({ room: ' Team-1 ', name: ' Ana ' })).toEqual({ room: 'team-1', name: 'Ana', seat: undefined });
  });

  test('an API key the API refuses answers 502 with what to check, and the secret is not echoed', async () => {
    fakeApi(401, { error: { code: 'unauthorized', message: 'invalid API key' } });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await POST(request({ room: 'lobby', name: 'Ana' }));
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).toMatch(/PURPLEUME_API_SECRET/);
    expect(text).not.toContain(SECRET);
    expect(errors.mock.calls.join(' ')).not.toContain(SECRET);
    errors.mockRestore();
  });

  test('other refusals pass the code on', async () => {
    fakeApi(403, { error: { code: 'account_suspended', message: '...' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await POST(request({ room: 'lobby', name: 'Ana' }));
    expect(res.status).toBe(502);
    expect(((await res.json()) as Answer).error).toMatch(/account_suspended/);
  });

  test('bad input answers 400', async () => {
    fakeApi();
    expect((await POST(request({ room: 'x', name: 'Ana' }))).status).toBe(400);
    const notJson = new Request('http://localhost/api/token', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: 'nope' });
    expect((await POST(notJson)).status).toBe(400);
  });

  test('each IP address gets LIMIT requests a minute', async () => {
    fakeApi();
    const ip = '192.0.2.77';
    for (let i = 0; i < LIMIT; i++) expect((await POST(request({ room: 'lobby', name: 'Ana' }, ip))).status).toBe(200);
    expect((await POST(request({ room: 'lobby', name: 'Ana' }, ip))).status).toBe(429);
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });

  test('without the secret it answers 500 and says what to set', async () => {
    const sent = fakeApi();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.PURPLEUME_API_SECRET;
    try {
      const res = await POST(request({ room: 'lobby', name: 'Ana' }));
      expect(res.status).toBe(500);
      expect(((await res.json()) as Answer).error).toMatch(/PURPLEUME_API_SECRET/);
      expect(sent).toHaveLength(0);
    } finally {
      process.env.PURPLEUME_API_SECRET = SECRET;
    }
  });
});
