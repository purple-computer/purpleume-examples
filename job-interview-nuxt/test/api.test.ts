// The routes over HTTP, on a built copy of the application. Nothing is sent
// to purpleUMe: tokens are signed locally with a made-up secret, and the
// webhook deliveries are signed here.
import { fileURLToPath } from 'node:url';
import { decodeToken, signWebhook } from '@purpleume/server';
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e';
import { describe, expect, test } from 'vitest';

import { API_SECRET, INTERVIEWER_PASSCODE, RECORDER_SECRET, WEBHOOK_SECRET } from './secrets';

describe('routes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    server: true,
    nuxtConfig: {
      runtimeConfig: {
        purpleumeApiSecret: API_SECRET,
        interviewerPasscode: INTERVIEWER_PASSCODE,
        purpleumeWebhookSecret: WEBHOOK_SECRET,
        // Nothing listens there: the record route is not called below.
        recorderUrl: 'http://127.0.0.1:9',
        recorderSecret: RECORDER_SECRET,
      },
    },
  });

  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

  async function signIn(name = 'Ivy'): Promise<string> {
    const res = await send('POST', '/api/session', { name, passcode: INTERVIEWER_PASSCODE });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    return res.headers.get('set-cookie')!.split(';')[0]!;
  }

  test('the start page and the health check answer', async () => {
    expect(await $fetch('/')).toContain('Interviewer passcode');
    expect(await $fetch('/healthz')).toBe('ok');
  });

  test('sign-in, scheduling, and the two kinds of tokens', async () => {
    expect((await send('POST', '/api/session', { name: 'Ivy', passcode: 'nope' })).status).toBe(403);
    expect((await send('POST', '/api/interviews', { candidateName: 'Cy', position: 'Engineer' })).status).toBe(401);
    const cookie = await signIn();
    expect(await (await send('GET', '/api/session', undefined, { cookie })).json()).toMatchObject({ interviewer: { name: 'Ivy' } });
    const { id, candidateLink } = await (await send('POST', '/api/interviews', { candidateName: 'Cy', position: 'Engineer' }, { cookie })).json();
    const key = new URLSearchParams(candidateLink.split('#')[1]).get('k');
    // The start page lists it for a signed-in interviewer, rendered on the server.
    expect(await (await fetch('/', { headers: { cookie } })).text()).toContain('Cy');

    expect((await send('POST', `/api/interviews/${id}/token`, {})).status).toBe(403);
    const cand = await (await send('POST', `/api/interviews/${id}/token`, { key })).json();
    expect(decodeToken(cand.token).claims).toMatchObject({ room: `interview-${id}`, sub: `candidate-${id}`, grants: { message: false } });
    const iv = await (await send('POST', `/api/interviews/${id}/token`, {}, { cookie })).json();
    expect(decodeToken(iv.token).claims.grants?.message).toBe(true);
    expect(iv.role).toBe('interviewer');
  });

  test('consent, the scorecard and the summary; the candidate cannot read scorecards', async () => {
    const cookie = await signIn('Max');
    const { id, candidateLink } = await (await send('POST', '/api/interviews', { candidateName: 'Di', position: 'Designer' }, { cookie })).json();
    const key = new URLSearchParams(candidateLink.split('#')[1]).get('k');
    expect((await send('POST', `/api/interviews/${id}/record`, undefined, { cookie })).status).toBe(409);
    expect((await send('POST', `/api/interviews/${id}/consent`, { key, consent: true })).status).toBe(200);
    expect((await send('PUT', `/api/interviews/${id}/scorecard`, { scores: { Communication: 4 }, notes: 'Calm' }, { cookie })).status).toBe(200);
    expect((await send('GET', `/api/interviews/${id}/summary`)).status).toBe(401);
    const s = await (await send('GET', `/api/interviews/${id}/summary`, undefined, { cookie })).json();
    expect(s.totals.Communication).toEqual({ average: 4, count: 1 });
    expect(s.consentAt).toBeTypeOf('number');
    expect((await fetch(`/interview/${id}/summary`, { headers: { cookie } })).status).toBe(200);
    expect((await fetch('/interview/ffffffffff', { headers: { cookie } })).status).toBe(404);
  });

  test('the recorder report needs the secret; the webhook is checked on the raw body', async () => {
    const cookie = await signIn();
    const { id } = await (await send('POST', '/api/interviews', { candidateName: 'Ed', position: 'Analyst' }, { cookie })).json();
    const report = { room: `interview-${id}`, files: ['000001-candidate-camera-video.mkv'] };
    expect((await send('POST', '/api/recordings', report, { authorization: 'Bearer wrong secret value' })).status).toBe(401);
    expect((await send('POST', '/api/recordings', report, { authorization: `Bearer ${RECORDER_SECRET}` })).status).toBe(200);

    const now = Math.floor(Date.now() / 1000);
    const event = {
      id: `evt_${String(now).padStart(26, '0')}`,
      type: 'room.finished',
      created: now,
      region: 'global',
      project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
      apiVersion: '2026-11-15',
      data: { room: { name: `interview-${id}`, sid: 'rm_1' } },
    };
    // Spaces the JSON parser would drop: the signature covers these exact bytes.
    const body = JSON.stringify(event, null, 2);
    const post = (signature: string) =>
      fetch('/api/webhooks/purpleume', { method: 'POST', headers: { 'content-type': 'application/json', 'Purpleume-Signature': signature, 'Purpleume-Event-Id': event.id }, body });
    expect((await post(signWebhook(body, 'whsec_' + 'evil'.repeat(8), now))).status).toBe(400);
    expect((await post(signWebhook(body, WEBHOOK_SECRET, now))).status).toBe(200);
    const s = await (await send('GET', `/api/interviews/${id}/summary`, undefined, { cookie })).json();
    expect(s.finishedAt).toBe(now * 1000);
    expect(s.recording).toEqual({ state: 'done', files: report.files });
    // Finished: no more tokens.
    expect((await send('POST', `/api/interviews/${id}/token`, {}, { cookie })).status).toBe(410);
  });
});
