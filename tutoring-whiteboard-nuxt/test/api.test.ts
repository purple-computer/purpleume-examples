// The routes over HTTP, on a built copy of the application. No request goes
// to purpleUMe: tokens are signed locally.
import { fileURLToPath } from 'node:url';
import { decodeToken } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET, TUTOR_PASSCODE } from './secrets';

describe('routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: { runtimeConfig: { purpleumeApiSecret: API_SECRET, tutorPasscode: TUTOR_PASSCODE } },
  });

  const post = async (path: string, body: unknown) => {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
  };

  test('the start page, the lesson page shell and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Open a lesson');
    // /lesson is rendered in the browser only: the server sends the empty shell.
    expect(await $fetch('/lesson')).not.toContain('Join the lesson');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('the tutor opens a lesson, and each link gives a token for its room and role', async () => {
    expect((await post('/api/lesson', { passcode: 'wrong' })).status).toBe(403);
    const lesson = await post('/api/lesson', { passcode: TUTOR_PASSCODE });
    expect(lesson.status).toBe(200);
    expect(lesson.cache).toBe('no-store');
    const tutor = await post('/api/token', { link: lesson.body.tutor, name: 'Tia' });
    const student = await post('/api/token', { link: lesson.body.student, name: 'Sam' });
    const tc = decodeToken(tutor.body.token).claims;
    const sc = decodeToken(student.body.token).claims;
    expect(tc.room).toBe(lesson.body.room);
    expect(sc.room).toBe(lesson.body.room);
    expect(tc.sub).toMatch(/^tutor-/);
    expect(sc.sub).toMatch(/^student-/);
    expect(sc.grants?.message).toBe(true);
    // A tampered link is refused.
    expect((await post('/api/token', { link: lesson.body.student.replace('.student.', '.tutor.'), name: 'Sam' })).status).toBe(403);
  });
});
