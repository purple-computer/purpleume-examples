import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LiveServer, ServerError } from '../src/api.ts';

function fakeServer(answers: Record<string, { status: number; body: unknown }>) {
  const calls: { path: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    const path = new URL(url).pathname;
    calls.push({ path, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers[path] ?? { status: 404, body: { error: 'not found' } };
    return { ok: a.status === 200, status: a.status, json: async () => a.body };
  };
  return { calls, fetchFn };
}

test('guide mode: the tour goes with the token, the ticket and the end', async () => {
  const { calls, fetchFn } = fakeServer({
    '/api/guide/sign-in': { status: 200, body: { session: 'g1' } },
    '/api/tours': { status: 200, body: { tour: 'tour.mac', title: 'Market' } },
    '/api/tickets': { status: 200, body: { ticket: 't.mac', link: 'livetour://ticket#t.mac' } },
    '/api/token': { status: 200, body: { token: 'jwt' } },
    '/api/tours/end': { status: 200, body: { ok: true } },
  });
  const s = new LiveServer('http://127.0.0.1:3001', fetchFn);
  await s.signIn('Rita', 'guide passcode');
  await s.newTour('Market');
  assert.equal(await s.ticket(), 'livetour://ticket#t.mac');
  assert.equal(await s.token(), 'jwt');
  await s.end();
  assert.deepEqual(calls.slice(2).map((c) => [c.path, c.body, c.headers.authorization]), [
    ['/api/tickets', { tour: 'tour.mac' }, 'Bearer g1'],
    ['/api/token', { tour: 'tour.mac' }, 'Bearer g1'],
    ['/api/tours/end', { tour: 'tour.mac' }, 'Bearer g1'],
  ]);
});

test('viewer mode: the ticket gives a session, and a refused ticket keeps nothing', async () => {
  const ok = fakeServer({
    '/api/tickets/redeem': { status: 200, body: { session: 'v1', title: 'Market' } },
    '/api/token': { status: 200, body: { token: 'jwt' } },
  });
  const s = new LiveServer('http://127.0.0.1:3001', ok.fetchFn);
  assert.equal(await s.redeem('t.mac', 'Viv'), 'Market');
  await s.token();
  assert.deepEqual(ok.calls[1].body, {});
  assert.equal(ok.calls[1].headers.authorization, 'Bearer v1');

  const bad = fakeServer({ '/api/tickets/redeem': { status: 403, body: { error: 'this ticket is not valid' } } });
  const s2 = new LiveServer('http://127.0.0.1:3001', bad.fetchFn);
  await assert.rejects(s2.redeem('x.mac', 'Viv'), (err: unknown) => err instanceof ServerError && err.status === 403);
});
