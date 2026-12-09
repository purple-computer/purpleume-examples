// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TUTOR_PASSCODE = 'tutor passcode for tests';
const lesson = await import('../api/lesson.js');
const token = await import('../api/token.js');
const { identityOf, lessonOf, linkFor, allow, LIMIT } = await import('../api/_lib.js');

let n = 0;
function request(path, body) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n % 250}` },
    body: JSON.stringify(body),
  });
}
const later = () => Math.floor(Date.now() / 1000) + 3600;

describe('POST /api/lesson', () => {
  test('the tutor gets a tutor link and a student link for the same new room', async () => {
    const res = await lesson.POST(request('/api/lesson', { passcode: 'tutor passcode for tests' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.room).toMatch(/^lesson-[0-9a-f]{12}$/);
    expect(lessonOf(body.tutor)).toEqual({ room: body.room, role: 'tutor' });
    expect(lessonOf(body.student)).toEqual({ room: body.room, role: 'student' });
  });

  test('a wrong passcode is refused', async () => {
    expect((await lesson.POST(request('/api/lesson', { passcode: 'guess' }))).status).toBe(403);
  });
});

describe('POST /api/token', () => {
  test('a student link gives a student token for that room, with the message grant', async () => {
    const link = linkFor('lesson-0123456789ab', 'student', later());
    const res = await token.POST(request('/api/token', { link, name: 'Sam' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe('lesson-0123456789ab');
    expect(claims.sub).toMatch(/^student-[0-9a-f-]{36}$/);
    expect(JSON.parse(claims.metadata)).toEqual({ role: 'student' });
    expect(claims.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(body.role).toBe('student');
  });

  test('expired, changed and made-up links are refused', async () => {
    const past = linkFor('lesson-0123456789ab', 'student', Math.floor(Date.now() / 1000) - 1);
    expect((await token.POST(request('/api/token', { link: past, name: 'Sam' }))).status).toBe(403);
    const good = linkFor('lesson-0123456789ab', 'student', later());
    const promoted = good.replace('.student.', '.tutor.');
    expect((await token.POST(request('/api/token', { link: promoted, name: 'Sam' }))).status).toBe(403);
    expect((await token.POST(request('/api/token', { link: 'lesson-0123456789ab.tutor.9999999999.x', name: 'Sam' }))).status).toBe(403);
  });

  test("a seat comes back with the same identity, and a student's seat cannot be used with the tutor link", async () => {
    const until = later();
    const student = linkFor('lesson-0123456789ab', 'student', until);
    const tutor = linkFor('lesson-0123456789ab', 'tutor', until);
    const first = await (await token.POST(request('/api/token', { link: student, name: 'Sam' }))).json();
    const again = await (await token.POST(request('/api/token', { link: student, name: 'Sam', seat: first.seat }))).json();
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect(identityOf('lesson-0123456789ab', first.seat)).toBe(first.identity);
    expect((await token.POST(request('/api/token', { link: tutor, name: 'Sam', seat: first.seat }))).status).toBe(400);
    expect((await token.POST(request('/api/token', { link: student, name: 'Sam', seat: 'student-x.y' }))).status).toBe(400);
  });

  test('the name is checked', async () => {
    const link = linkFor('lesson-0123456789ab', 'tutor', later());
    expect((await token.POST(request('/api/token', { link, name: ' ' }))).status).toBe(400);
  });

  test('each IP address gets LIMIT requests a minute', () => {
    const t = 1_000_000;
    for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
    expect(allow('192.0.2.78', t)).toBe(false);
  });
});
