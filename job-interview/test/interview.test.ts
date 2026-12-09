import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

import { freshKv, params, request, signedIn } from './helpers';
import { candidateKey, cleanScorecard, create, getInterview, newInterview, summary } from '../lib/interviews';
import { interviewerFromValue } from '../lib/session';
import { panelRecipients } from '../lib/panel';
import { POST as signIn } from '../app/api/session/route';
import { POST as schedule } from '../app/api/interviews/route';
import { POST as token } from '../app/api/interviews/[id]/token/route';
import { POST as consent } from '../app/api/interviews/[id]/consent/route';
import { PUT as scorecard } from '../app/api/interviews/[id]/scorecard/route';

test('sign-in needs the passcode and sets a signed cookie', async () => {
  freshKv();
  assert.equal((await signIn(request('/api/session', null, { name: 'Ivy', passcode: 'nope' }))).status, 403);
  const res = await signIn(request('/api/session', null, { name: 'Ivy', passcode: 'interviewer passcode for tests' }));
  assert.equal(res.status, 200);
  const value = /job-interview-session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1];
  assert.equal(interviewerFromValue(value)?.name, 'Ivy');
  assert.equal(interviewerFromValue(value.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A'))), null);
});

test('only interviewers schedule; the candidate link carries a key that is not stored', async () => {
  const kv = freshKv();
  assert.equal((await schedule(request('/api/interviews', null, { candidateName: 'Cy', position: 'Engineer' }))).status, 401);
  const res = await schedule(request('/api/interviews', signedIn(), { candidateName: 'Cy', position: 'Engineer' }));
  const body = await res.json();
  const interview = (await getInterview(kv, body.id))!;
  assert.equal(body.candidateLink, `/i/${interview.id}#k=${candidateKey(interview)}`);
  assert.ok(!JSON.stringify(interview).includes(candidateKey(interview)));
});

test('the candidate key gives a candidate token without messages; a signed-in interviewer gets panel chat', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const cand = await (await token(request('/x', null, { key: candidateKey(i) }), params(i.id))).json();
  const c = decodeToken(cand.token).claims;
  assert.equal(c.room, i.room);
  assert.equal(c.sub, `candidate-${i.id}`);
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  const cookie = signedIn('Ivy');
  const iv = await (await token(request('/x', cookie, {}), params(i.id))).json();
  const v = decodeToken(iv.token).claims;
  assert.equal(v.sub, interviewerFromValue(cookie)!.id);
  assert.equal(v.grants?.message, true);
  assert.deepEqual(JSON.parse(v.metadata!), { role: 'interviewer' });
});

test('no key, a wrong key, an unknown or finished interview: no token', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  assert.equal((await token(request('/x', null, {}), params(i.id))).status, 403);
  assert.equal((await token(request('/x', null, { key: candidateKey({ id: '0000000000' }) }), params(i.id))).status, 403);
  assert.equal((await token(request('/x', null, { key: candidateKey(i) }), params('ffffffffff'))).status, 404);
  assert.equal((await token(request('/x', null, { key: candidateKey(i) }), params('../etc'))).status, 404);
  await kv.set(`interview:${i.id}`, { ...i, finishedAt: Date.now() });
  assert.equal((await token(request('/x', null, { key: candidateKey(i) }), params(i.id))).status, 410);
});

test('consent is stored with the candidate key only', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  assert.equal((await consent(request('/x', null, { key: 'nope', consent: true }), params(i.id))).status, 404);
  assert.equal((await consent(request('/x', null, { key: candidateKey(i) }), params(i.id))).status, 400);
  assert.equal((await consent(request('/x', null, { key: candidateKey(i), consent: true }), params(i.id))).status, 200);
  assert.ok((await getInterview(kv, i.id))!.consentAt);
});

test('scorecards: each interviewer saves their own, values are checked, the summary averages', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  assert.equal((await scorecard(request('/x', null, { scores: {}, notes: '' }, 'PUT'), params(i.id))).status, 401);
  assert.equal((await scorecard(request('/x', signedIn(), { scores: { Communication: 9 }, notes: '' }, 'PUT'), params(i.id))).status, 400);
  assert.equal((await scorecard(request('/x', signedIn(), { scores: { Charm: 3 }, notes: '' }, 'PUT'), params(i.id))).status, 400);
  await scorecard(request('/x', signedIn('Ivy'), { scores: { Communication: 4, 'Problem solving': 5 }, notes: 'Clear answers' }, 'PUT'), params(i.id));
  await scorecard(request('/x', signedIn('Max'), { scores: { Communication: 3 }, notes: '' }, 'PUT'), params(i.id));
  const saved = (await getInterview(kv, i.id))!;
  assert.equal(Object.keys(saved.scorecards).length, 2);
  const s = summary(saved);
  assert.deepEqual(s.Communication, { average: 3.5, count: 2 });
  assert.deepEqual(s['Problem solving'], { average: 5, count: 1 });
  assert.deepEqual(s.Collaboration, { average: null, count: 0 });
  assert.equal(cleanScorecard({ scores: {}, notes: 'x'.repeat(5001) }, 'Ivy'), null);
});

test('panel chat goes to the other interviewers only, and never to everyone', () => {
  const ids = ['candidate-0123456789', 'interviewer-a', 'interviewer-b', 'recorder'];
  assert.deepEqual(panelRecipients(ids, 'interviewer-a'), ['interviewer-b']);
  assert.equal(panelRecipients(['candidate-0123456789', 'interviewer-a'], 'interviewer-a'), null);
});
