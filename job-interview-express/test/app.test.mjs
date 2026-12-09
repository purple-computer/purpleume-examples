import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { decodeToken, signWebhook } from '@purpleume/server';

import { CANDIDATE_GRANTS, COOKIE, createApp, INTERVIEWER_GRANTS, parseReport, TOKEN_TTL } from '../app.mjs';
import { cleanScorecard, Interviews, newInterview, summary } from '../interviews.mjs';
import { panelRecipients } from '../public/panel.js';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const passcode = 'interviewer passcode for tests';
const webhookSecret = 'whsec_' + 'test'.repeat(8);
const recorderSecret = 'recorder secret for tests';

// The REST client and the recorder, replaced: the calls are recorded instead of sent.
const removed = [];
const rest = { participants: { remove: async (...args) => void removed.push(args) } };
const asked = [];
let recorderAnswer = 202;
const fakeFetch = async (url, init) => {
  asked.push({ url, auth: new Headers(init.headers).get('authorization'), body: String(init.body) });
  return new Response('{}', { status: recorderAnswer });
};

let interviews;
let server;
let base;

before(async () => {
  interviews = new Interviews();
  server = createApp({ apiSecret, passcode, webhookSecret, recorderUrl: 'http://recorder.test/', recorderSecret, rest, fetch: fakeFetch, interviews }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  removed.length = 0;
  asked.length = 0;
  recorderAnswer = 202;
});

const call = (path, { method = 'POST', cookie, body, headers = {} } = {}) =>
  fetch(base + path, {
    method,
    redirect: 'manual',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });

/** Signs in and returns the cookie header to send back. */
async function signIn(name = 'Ivy') {
  const res = await call('/api/session', { body: { name, passcode } });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

/** Schedules an interview, returning it and the key of the candidate's link. */
async function schedule(cookie) {
  const res = await call('/api/interviews', { cookie, body: { candidateName: 'Cy', position: 'Engineer' } });
  const { id, candidateLink } = await res.json();
  return { interview: interviews.get(id), key: new URLSearchParams(candidateLink.split('#')[1]).get('k'), candidateLink };
}

test('healthz, the pages and the browser SDK', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Video interviews/);
  assert.match(await (await fetch(`${base}/i/0123456789`)).text(), /Your video interview/);
  const sdk = await fetch(`${base}/rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
});

test('sign-in needs the passcode and sets a signed cookie', async () => {
  assert.equal((await call('/api/session', { body: { name: 'Ivy', passcode: 'nope' } })).status, 403);
  assert.equal((await call('/api/session', { body: { name: '', passcode } })).status, 400);
  const cookie = await signIn('Ivy');
  assert.ok(cookie.startsWith(`${COOKIE}=`));
  const me = await (await call('/api/session', { method: 'GET', cookie })).json();
  assert.equal(me.name, 'Ivy');
  assert.match(me.id, /^interviewer-[0-9a-f-]{36}$/);
  assert.equal((await call('/api/session', { method: 'GET', cookie: cookie.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')) })).status, 401);
});

test('interviewer pages redirect to sign-in without the session', async () => {
  const res = await call('/interview/0123456789', { method: 'GET' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  assert.equal((await call('/interview/0123456789', { method: 'GET', cookie: await signIn() })).status, 200);
});

test('only interviewers schedule; the candidate link carries a key that is not stored', async () => {
  assert.equal((await call('/api/interviews', { body: { candidateName: 'Cy', position: 'Engineer' } })).status, 401);
  const { interview, key, candidateLink } = await schedule(await signIn());
  assert.equal(candidateLink, `/i/${interview.id}#k=${key}`);
  assert.equal(interview.room, `interview-${interview.id}`);
  assert.ok(!JSON.stringify(interview).includes(key));
});

test('the candidate key gives a candidate token without messages; a signed-in interviewer gets panel chat', async () => {
  const cookie = await signIn('Ivy');
  const { interview, key } = await schedule(cookie);
  const cand = await (await call(`/api/interviews/${interview.id}/token`, { body: { key } })).json();
  const c = decodeToken(cand.token).claims;
  assert.equal(c.room, interview.room);
  assert.equal(c.sub, `candidate-${interview.id}`);
  assert.equal(c.name, 'Cy');
  assert.equal(c.exp - c.iat, TOKEN_TTL);
  assert.deepEqual(c.grants, CANDIDATE_GRANTS);
  assert.equal(c.grants.message, false);

  const me = await (await call('/api/session', { method: 'GET', cookie })).json();
  const iv = await (await call(`/api/interviews/${interview.id}/token`, { cookie, body: {} })).json();
  const v = decodeToken(iv.token).claims;
  assert.equal(v.sub, me.id);
  assert.equal(v.room, interview.room);
  assert.deepEqual(v.grants, INTERVIEWER_GRANTS);
  assert.deepEqual(JSON.parse(v.metadata), { role: 'interviewer' });
});

test('no key, a wrong key, an unknown or finished interview: no token', async () => {
  const { interview, key } = await schedule(await signIn());
  const token = (id, body) => call(`/api/interviews/${id}/token`, { body });
  assert.equal((await token(interview.id, {})).status, 403);
  assert.equal((await token(interview.id, { key: key.replace(/^./, (ch) => (ch === 'A' ? 'B' : 'A')) })).status, 403);
  assert.equal((await token('ffffffffff', { key })).status, 404);
  assert.equal((await token('..%2Fetc', { key })).status, 404);
  interview.finishedAt = Date.now();
  assert.equal((await token(interview.id, { key })).status, 410);
});

test('consent is stored with the candidate key only', async () => {
  const { interview, key } = await schedule(await signIn());
  const consent = (body) => call(`/api/interviews/${interview.id}/consent`, { body });
  assert.equal((await consent({ key: 'nope', consent: true })).status, 404);
  assert.equal((await consent({ key })).status, 400);
  assert.equal((await consent({ key, consent: true })).status, 200);
  assert.ok(interview.consentAt);
});

test('scorecards: each interviewer saves their own, values are checked, the summary averages', async () => {
  const ivy = await signIn('Ivy');
  const max = await signIn('Max');
  const { interview } = await schedule(ivy);
  const put = (cookie, body) => call(`/api/interviews/${interview.id}/scorecard`, { method: 'PUT', cookie, body });
  assert.equal((await put(null, { scores: {}, notes: '' })).status, 401);
  assert.equal((await put(ivy, { scores: { Communication: 9 }, notes: '' })).status, 400);
  assert.equal((await put(ivy, { scores: { Charm: 3 }, notes: '' })).status, 400);
  assert.equal((await put(ivy, { scores: { Communication: 4, 'Problem solving': 5 }, notes: 'Clear answers' })).status, 200);
  assert.equal((await put(max, { scores: { Communication: 3 }, notes: '' })).status, 200);
  assert.equal(Object.keys(interview.scorecards).length, 2);
  const s = summary(interview);
  assert.deepEqual(s.Communication, { average: 3.5, count: 2 });
  assert.deepEqual(s['Problem solving'], { average: 5, count: 1 });
  assert.deepEqual(s.Collaboration, { average: null, count: 0 });
  assert.equal(cleanScorecard({ scores: {}, notes: 'x'.repeat(5001) }, 'Ivy'), null);
  const page = await (await call(`/api/interviews/${interview.id}/summary`, { method: 'GET', cookie: max })).json();
  assert.equal(page.cards.length, 2);
  assert.equal((await call(`/api/interviews/${interview.id}/summary`, { method: 'GET' })).status, 401);
});

test('panel chat goes to the other interviewers only, and never to everyone', () => {
  const ids = ['candidate-0123456789', 'interviewer-a', 'interviewer-b', 'recorder'];
  assert.deepEqual(panelRecipients(ids, 'interviewer-a'), ['interviewer-b']);
  assert.equal(panelRecipients(['candidate-0123456789', 'interviewer-a'], 'interviewer-a'), null);
});

test('recording is refused until the candidate agreed, then the recorder is asked with the secret', async () => {
  const cookie = await signIn();
  const { interview } = await schedule(cookie);
  const record = (c) => call(`/api/interviews/${interview.id}/record`, { cookie: c });
  assert.equal((await record(null)).status, 401);
  assert.equal((await record(cookie)).status, 409);
  interview.consentAt = Date.now();
  assert.equal((await record(cookie)).status, 200);
  assert.deepEqual(asked, [{ url: 'http://recorder.test/record', auth: `Bearer ${recorderSecret}`, body: JSON.stringify({ room: interview.room }) }]);
  assert.equal(interview.recording.state, 'starting');
  // Asked again while it starts: no second request.
  assert.equal((await record(cookie)).status, 200);
  assert.equal(asked.length, 1);
});

test('a recorder that does not answer marks the recording failed', async () => {
  const cookie = await signIn();
  const { interview } = await schedule(cookie);
  interview.consentAt = Date.now();
  recorderAnswer = 500;
  const res = await call(`/api/interviews/${interview.id}/record`, { cookie });
  assert.equal(res.status, 502);
  assert.equal(interview.recording.state, 'failed');
});

test('the recorder reports its files with the secret; anyone else is refused', async () => {
  const { interview } = await schedule(await signIn());
  const report = { room: interview.room, files: ['000120-candidate-x-camera-video.mkv'] };
  assert.equal((await call('/api/recordings', { body: report })).status, 401);
  assert.equal((await call('/api/recordings', { body: report, headers: { authorization: 'Bearer wrong' } })).status, 401);
  const res = await call('/api/recordings', { body: report, headers: { authorization: `Bearer ${recorderSecret}` } });
  assert.equal(res.status, 200);
  assert.deepEqual(interview.recording, { state: 'done', files: report.files });
  assert.equal(parseReport({ room: interview.room, files: ['../../etc/passwd'] }), null);
  assert.equal(parseReport({ room: 'other', files: [] }), null);
});

test('remove disconnects someone else through the REST API, never yourself or the recorder', async () => {
  const cookie = await signIn();
  const me = await (await call('/api/session', { method: 'GET', cookie })).json();
  const { interview } = await schedule(cookie);
  const remove = (c, identity) => call(`/api/interviews/${interview.id}/remove`, { cookie: c, body: { identity } });
  assert.equal((await remove(null, 'candidate-x')).status, 401);
  assert.equal((await remove(cookie, 'recorder')).status, 400);
  assert.equal((await remove(cookie, me.id)).status, 400);
  assert.equal((await remove(cookie, 'stranger-1')).status, 200);
  assert.deepEqual(removed, [[interview.room, 'stranger-1']]);
});

let n = 0;
function delivery(type, room, identity = 'candidate-x', secret = webhookSecret) {
  const now = Math.floor(Date.now() / 1000);
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created: now,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name: identity } },
  };
  const body = JSON.stringify(event);
  return { created: now, send: () => call('/api/webhooks/purpleume', { body, headers: { 'Purpleume-Signature': signWebhook(body, secret, now), 'Purpleume-Event-Id': event.id } }) };
}

test('webhook: signature checked on the raw body, the recorder joining and the room finishing are applied once', async () => {
  const interview = interviews.add(newInterview('Cy', 'Engineer'));
  interview.recording.state = 'starting';
  assert.equal((await delivery('room.finished', interview.room, 'x', 'whsec_' + 'evil'.repeat(8)).send()).status, 400);
  const joined = await delivery('participant.joined', interview.room, 'recorder').send();
  assert.deepEqual(await joined.json(), { note: 'recorder joined' });
  assert.equal(interview.recording.state, 'recording');
  const finished = delivery('room.finished', interview.room);
  assert.deepEqual(await (await finished.send()).json(), { note: 'finished' });
  assert.equal(interview.finishedAt, finished.created * 1000);
  assert.deepEqual(await (await finished.send()).json(), { note: 'duplicate' });
});

test('without the secret, the routes say what to set and sign nothing', async () => {
  const bare = createApp({ apiSecret: '', passcode: '' }).listen(0);
  await new Promise((r) => bare.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${bare.address().port}/api/interviews/0123456789/token`, { method: 'POST' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  } finally {
    bare.close();
  }
});
