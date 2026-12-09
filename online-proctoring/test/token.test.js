// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PROCTOR_PASSCODE = 'proctor passcode 42';
const { POST, parse, CANDIDATE_GRANTS, PROCTOR_GRANTS } = await import('../api/token.js');
const { identityOf, seatFor, allow, LIMIT, passcodeOk, endAttempt } = await import('../api/_lib.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/token', () => {
  test('a candidate sends camera, microphone and screen, receives nothing, sends no messages', async () => {
    const res = await POST(request({ exam: 'Math-101', name: 'Ana' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.proctor).toBe(false);
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('math-101');
    expect(claims.name).toBe('Ana');
    expect(claims.sub).toMatch(/^candidate-[0-9a-f-]{36}$/);
    expect(claims.grants).toEqual({ publish: true, subscribe: false, sources: ['camera', 'microphone', 'screen'], message: false });
    expect(claims.grants).toEqual(CANDIDATE_GRANTS);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(identityOf('math-101', body.seat)).toBe(claims.sub);
  });

  test('the proctor passcode gives a receive-only token that may send messages; a wrong one is refused', async () => {
    const body = await (await POST(request({ exam: 'math-101', name: 'Pat', passcode: 'proctor passcode 42' }))).json();
    expect(body.proctor).toBe(true);
    const { claims } = decodeToken(body.token);
    expect(claims.sub).toMatch(/^proctor-/);
    expect(claims.grants).toEqual({ publish: false, subscribe: true, sources: [], message: true });
    expect(claims.grants).toEqual(PROCTOR_GRANTS);
    expect((await POST(request({ exam: 'math-101', name: 'Pat', passcode: 'guess' }))).status).toBe(403);
  });

  test('without PROCTOR_PASSCODE (or a short one) nobody is a proctor', () => {
    const saved = process.env.PROCTOR_PASSCODE;
    try {
      delete process.env.PROCTOR_PASSCODE;
      expect(passcodeOk('')).toBe(false);
      process.env.PROCTOR_PASSCODE = 'short';
      expect(passcodeOk('short')).toBe(false);
    } finally {
      process.env.PROCTOR_PASSCODE = saved;
    }
  });

  test('a seat brings back the same identity and role, in its own exam only', async () => {
    const first = await (await POST(request({ exam: 'math-101', name: 'Ana' }))).json();
    const again = await (await POST(request({ exam: 'math-101', name: 'Ana', seat: first.seat, passcode: 'proctor passcode 42' }))).json();
    const { claims } = decodeToken(again.token);
    expect(claims.sub).toBe(first.identity);
    // The passcode does not turn a candidate's seat into a proctor's.
    expect(claims.grants).toEqual(CANDIDATE_GRANTS);
    expect((await POST(request({ exam: 'other-exam', name: 'Ana', seat: first.seat }))).status).toBe(400);
  });

  test('a removed candidate gets no new token with the seat', async () => {
    const first = await (await POST(request({ exam: 'math-101', name: 'Ana' }))).json();
    endAttempt(first.identity);
    const res = await POST(request({ exam: 'math-101', name: 'Ana', seat: first.seat }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('the proctor ended this attempt');
  });

  test('a forged seat is refused', async () => {
    const forged = 'proctor-00000000-0000-4000-8000-000000000001.not-the-mac';
    expect(identityOf('math-101', forged)).toBeNull();
    expect((await POST(request({ exam: 'math-101', name: 'Ana', seat: forged }))).status).toBe(400);
    expect(identityOf('math-101', seatFor('elsewhere', 'proctor-00000000-0000-4000-8000-000000000001'))).toBeNull();
  });

  test('exam and name are checked', async () => {
    expect(parse({ exam: 'ab', name: 'x' }).error).toBeTruthy();
    expect(parse({ exam: '../admin', name: 'x' }).error).toBeTruthy();
    expect(parse({ exam: 'math-101', name: '' }).error).toBeTruthy();
    expect(parse({ exam: 'math-101', name: 'x'.repeat(41) }).error).toBeTruthy();
    expect(parse({ exam: 'math-101', name: 'a\nb' }).error).toBeTruthy();
    expect(parse(null).error).toBeTruthy();
    expect((await POST(request({ exam: 'x', name: 'Ana' }))).status).toBe(400);
  });

  test('without the secret it answers 500', async () => {
    vi.resetModules();
    const saved = process.env.PURPLEUME_API_SECRET;
    delete process.env.PURPLEUME_API_SECRET;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fresh = await import('../api/token.js');
      expect((await fresh.POST(request({ exam: 'math-101', name: 'Ana' }))).status).toBe(500);
    } finally {
      process.env.PURPLEUME_API_SECRET = saved;
      vi.restoreAllMocks();
    }
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
    expect(allow('192.0.2.78', t + 60_001)).toBe(true);
  });
});
