// The API routes over HTTP, on a built copy of the application. The REST API
// is not called here: see class-actions.test.ts.
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET } from './secrets';

const PASSCODE = 'test-passcode-1234';

describe('API routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, teacherPasscode: PASSCODE } },
  });

  /** A request with the session cookie (none: a new visitor). Returns the status, the body and the cookie. */
  async function call(method: string, path: string, body?: unknown, cookie?: string) {
    const headers: Record<string, string> = { 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 250)}` };
    if (cookie) headers.cookie = `online-class-session=${cookie}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie')?.match(/online-class-session=([^;]*)/)?.[1];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set ?? cookie };
  }

  test('the page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Teach a class');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('a wrong passcode starts nothing', async () => {
    const res = await call('POST', '/api/teacher', { passcode: 'wrong passcode' });
    expect(res).toMatchObject({ status: 401, body: { error: 'wrong passcode' } });
    expect(res.cookie).toBeUndefined();
  });

  test('the teacher starts a class, a student joins it, and each token says what they may do', async () => {
    const teacher = await call('POST', '/api/teacher', { passcode: PASSCODE });
    expect(teacher.status).toBe(200);
    expect(teacher.body.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(await call('GET', '/api/me', undefined, teacher.cookie)).toMatchObject({ body: { role: 'teacher', code: teacher.body.code } });

    const t = decodeToken((await call('POST', '/api/token', undefined, teacher.cookie)).body.token).claims;
    expect(t.sub).toBe('teacher');
    expect(t.room).toMatch(/^class-[0-9a-f-]{36}$/);
    expect(t.grants?.sources).toEqual(['camera', 'microphone', 'screen']);

    const student = await call('POST', '/api/join', { code: teacher.body.code.toLowerCase(), name: '  Ada  ' });
    expect(student).toMatchObject({ status: 200, body: { code: teacher.body.code, name: 'Ada' } });
    expect(await call('GET', '/api/me', undefined, student.cookie)).toMatchObject({ body: { role: 'student', name: 'Ada', allowed: false } });
    const s = decodeToken((await call('POST', '/api/token', undefined, student.cookie)).body.token).claims;
    expect(s.room).toBe(t.room);
    expect(s.sub).toMatch(/^s-[0-9a-f-]{36}$/);
    expect(s.sub).not.toBe(student.cookie);
    expect(s.grants).toMatchObject({ publish: false, message: true });

    // Teachers only.
    expect((await call('POST', '/api/speak', { identity: s.sub, allowed: true }, student.cookie)).status).toBe(403);
    expect((await call('POST', '/api/end', undefined, student.cookie)).status).toBe(403);
    expect((await call('POST', '/api/speak', { identity: 's-nobody', allowed: true }, teacher.cookie)).status).toBe(404);

    // Leaving ends the student's session.
    expect((await call('POST', '/api/leave', undefined, student.cookie)).status).toBe(204);
    expect((await call('POST', '/api/token', undefined, student.cookie)).status).toBe(404);
  });

  test('without a class: no token, and a wrong code is refused', async () => {
    expect(await call('POST', '/api/token')).toMatchObject({ status: 404, body: { error: 'not in a class' } });
    expect(await call('GET', '/api/me')).toMatchObject({ status: 200, body: { role: null } });
    expect(await call('POST', '/api/join', { code: 'ZZZZZZ', name: 'Ada' })).toMatchObject({ status: 404, body: { error: 'no class with this code' } });
    expect(await call('POST', '/api/join', { code: 'ZZZZZZ', name: ' ' })).toMatchObject({ status: 400, body: { error: 'enter your name' } });
  });
});
