import { AccessToken, decodeToken } from '@purpleume/server';
import { describe, expect, test } from 'vitest';

import { GRANTS, LIMIT, LINK_SECONDS, allow, cleanName, identityOf, issueToken, lessonOf, linkFor, openLesson } from '../src/lib/server/lessons.ts';
import { API_SECRET, TUTOR_PASSCODE } from './secrets.ts';

// Tokens are signed locally with the made-up secret: nothing is sent.
const tokens = new AccessToken({ apiSecret: API_SECRET });
const later = () => Math.floor(Date.now() / 1000) + 3600;
const ROOM = 'lesson-0123456789ab';

describe('openLesson', () => {
  test('the tutor gets a tutor link and a student link for the same new room, valid for three hours', () => {
    const now = Date.now();
    const answer = openLesson(API_SECRET, TUTOR_PASSCODE, { passcode: TUTOR_PASSCODE }, now);
    expect(answer.status).toBe(200);
    const body = answer.body as { room: string; tutor: string; student: string };
    expect(body.room).toMatch(/^lesson-[0-9a-f]{12}$/);
    expect(lessonOf(API_SECRET, body.tutor)).toEqual({ room: body.room, role: 'tutor' });
    expect(lessonOf(API_SECRET, body.student)).toEqual({ room: body.room, role: 'student' });
    expect(lessonOf(API_SECRET, body.student, now + (LINK_SECONDS + 1) * 1000)).toBeNull();
    // Another server (another secret) does not accept them.
    expect(lessonOf(`${API_SECRET}x`, body.student)).toBeNull();
  });

  test('a wrong passcode is refused, and a short TUTOR_PASSCODE opens nothing', () => {
    expect(openLesson(API_SECRET, TUTOR_PASSCODE, { passcode: 'guess' }).status).toBe(403);
    expect(openLesson(API_SECRET, TUTOR_PASSCODE, null).status).toBe(403);
    expect(openLesson(API_SECRET, 'short', { passcode: 'short' }).status).toBe(500);
  });
});

describe('issueToken', () => {
  test('a student link gives a student token for that room, with the message grant', () => {
    const link = linkFor(API_SECRET, ROOM, 'student', later());
    const answer = issueToken(tokens, API_SECRET, { link, name: 'Sam' });
    expect(answer.status).toBe(200);
    const body = answer.body as { token: string; identity: string; role: string; seat: string };
    const { claims } = decodeToken(body.token);
    expect(claims.room).toBe(ROOM);
    expect(claims.sub).toMatch(/^student-[0-9a-f-]{36}$/);
    expect(JSON.parse(claims.metadata as string)).toEqual({ role: 'student' });
    expect(claims.grants).toEqual({ ...GRANTS, sources: ['camera', 'microphone'] });
    expect(claims.grants?.message).toBe(true);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(body.role).toBe('student');
  });

  test('expired, changed and made-up links are refused', () => {
    const past = linkFor(API_SECRET, ROOM, 'student', Math.floor(Date.now() / 1000) - 1);
    expect(issueToken(tokens, API_SECRET, { link: past, name: 'Sam' }).status).toBe(403);
    const promoted = linkFor(API_SECRET, ROOM, 'student', later()).replace('.student.', '.tutor.');
    expect(issueToken(tokens, API_SECRET, { link: promoted, name: 'Sam' }).status).toBe(403);
    expect(issueToken(tokens, API_SECRET, { link: `${ROOM}.tutor.9999999999.x`, name: 'Sam' }).status).toBe(403);
    expect(issueToken(tokens, API_SECRET, null).status).toBe(403);
  });

  test("a seat comes back with the same identity, and a student's seat cannot be used with the tutor link", () => {
    const until = later();
    const student = linkFor(API_SECRET, ROOM, 'student', until);
    const tutor = linkFor(API_SECRET, ROOM, 'tutor', until);
    const first = issueToken(tokens, API_SECRET, { link: student, name: 'Sam' }).body as { identity: string; seat: string };
    const again = issueToken(tokens, API_SECRET, { link: student, name: 'Sam', seat: first.seat }).body as { token: string };
    expect(decodeToken(again.token).claims.sub).toBe(first.identity);
    expect(identityOf(API_SECRET, ROOM, first.seat)).toBe(first.identity);
    expect(identityOf(API_SECRET, 'lesson-ffffffffffff', first.seat)).toBeNull();
    expect(issueToken(tokens, API_SECRET, { link: tutor, name: 'Sam', seat: first.seat }).status).toBe(400);
    expect(issueToken(tokens, API_SECRET, { link: student, name: 'Sam', seat: 'student-x.y' }).status).toBe(400);
  });

  test('the name is checked', () => {
    const link = linkFor(API_SECRET, ROOM, 'tutor', later());
    expect(issueToken(tokens, API_SECRET, { link, name: ' ' }).status).toBe(400);
    expect(cleanName('a\u0007b')).toBeNull();
    expect(cleanName('x'.repeat(41))).toBeNull();
    expect(cleanName('  Ann ')).toBe('Ann');
  });
});

test('each IP address gets LIMIT requests a minute', () => {
  const t = 1_000_000;
  for (let i = 0; i < LIMIT; i++) expect(allow('192.0.2.78', t)).toBe(true);
  expect(allow('192.0.2.78', t)).toBe(false);
  expect(allow('192.0.2.79', t)).toBe(true);
  expect(allow('192.0.2.78', t + 60_001)).toBe(true);
});
