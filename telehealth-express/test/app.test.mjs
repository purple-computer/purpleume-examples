import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { decodeToken, signWebhook } from '@purpleume/server';

import { createApp } from '../app.mjs';
import { Visits } from '../visits.mjs';

// Made-up values of the right shape: tokens are signed locally, and the REST
// client that closes rooms is replaced.
const apiSecret = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const clinicianPasscode = 'correct horse battery';
const webhookSecret = 'whsec_test_only';
const closed = [];
const rest = { rooms: { close: async (room) => { closed.push(room); } } };
const visits = new Visits();
let server;
let base;

before(async () => {
  server = createApp({ apiSecret, clinicianPasscode, webhookSecret, rest, visits, limitPerMinute: 10_000, signInLimit: 10_000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => { closed.length = 0; });

function call(path, { method = 'POST', body, cookie } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
}

async function signIn() {
  const res = await call('/api/clinic/session', { body: { passcode: clinicianPasscode } });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

/** A visit and a patient session from its link. */
async function newVisit(clinic, name = 'Ana Silva') {
  const res = await call('/api/clinic/visits', { cookie: clinic, body: { patientName: name } });
  assert.equal(res.status, 201);
  const { id, link } = await res.json();
  const open = await fetch(link.replace(/^http:\/\/[^/]+/, base), { redirect: 'manual' });
  assert.equal(open.status, 303);
  assert.equal(open.headers.get('location'), '/visit');
  const setCookie = open.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  return { id, link, patient: setCookie.split(';')[0] };
}

/** Opens an event stream and returns a function that waits for the next event of a name. */
async function stream(path, cookie) {
  const ac = new AbortController();
  const res = await fetch(base + path, { headers: { cookie }, signal: ac.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  const next = async (name) => {
    for (;;) {
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = block.match(/^event: (.*)$/m)?.[1];
        const data = block.match(/^data: (.*)$/m)?.[1];
        if (event === name) return JSON.parse(data);
      }
      const { value, done } = await reader.read();
      if (done) throw new Error(`stream ended before ${name}`);
      buf += value;
    }
  };
  return { next, close: () => ac.abort() };
}

test('healthz, the pages and the browser SDK', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/clinic`)).text(), /<title>/);
  assert.match(await (await fetch(`${base}/visit`)).text(), /<title>/);
  const sdk = await fetch(`${base}/rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
});

test('clinic routes need the clinician session; a wrong passcode is refused', async () => {
  assert.equal((await call('/api/clinic/session', { body: { passcode: 'wrong passcode here' } })).status, 401);
  assert.equal((await call('/api/clinic/visits', { body: { patientName: 'Ana' } })).status, 401);
  assert.equal((await call('/api/clinic/events', { method: 'GET' })).status, 401);
  assert.equal((await call('/api/clinic/visits/x/admit')).status, 401);
  assert.equal((await call('/api/clinic/visits/x/end')).status, 401);
  assert.equal((await call('/api/clinic/visits/x/token', { cookie: 'telehealth-clinician=9999999999.forged' })).status, 401);
  const clinic = await signIn();
  assert.deepEqual(await (await call('/api/clinic/session', { method: 'GET', cookie: clinic })).json(), { signedIn: true });
  assert.equal((await call('/api/clinic/visits', { cookie: clinic, body: { patientName: '  ' } })).status, 400);
  assert.equal((await call('/api/clinic/visits/nope/admit', { cookie: clinic })).status, 404);
});

test('an unknown link shows the gone page; the patient routes need the link cookie', async () => {
  const res = await fetch(`${base}/v/not-a-key`, { redirect: 'manual' });
  assert.equal(res.status, 404);
  assert.match(await res.text(), /<html/i);
  assert.equal((await call('/api/visit', { method: 'GET' })).status, 404);
  assert.equal((await call('/api/visit/events', { method: 'GET' })).status, 404);
  assert.equal((await call('/api/visit/token')).status, 403);
});

test('admitting needs the patient in the waiting room; the token arrives on their event stream', async () => {
  const clinic = await signIn();
  const { id, patient } = await newVisit(clinic);
  assert.deepEqual(await (await call('/api/visit', { method: 'GET', cookie: patient })).json(), { patientName: 'Ana Silva', state: 'scheduled' });
  assert.equal((await call(`/api/clinic/visits/${id}/admit`, { cookie: clinic })).status, 409, 'not waiting yet');
  assert.equal((await call('/api/visit/token', { cookie: patient })).status, 403, 'not admitted yet');

  const lobby = await stream('/api/clinic/events', clinic);
  const waiting = await stream('/api/visit/events', patient);
  await waiting.next('waiting');
  let list;
  do list = await lobby.next('visits'); while (list.find((v) => v.id === id)?.state !== 'waiting');

  const res = await call(`/api/clinic/visits/${id}/admit`, { cookie: clinic });
  assert.equal(res.status, 200);
  const clinician = decodeToken((await res.json()).token).claims;
  const { token } = await waiting.next('admitted');
  const claims = decodeToken(token).claims;
  assert.equal(claims.sub, 'patient');
  assert.equal(clinician.sub, 'clinician');
  assert.equal(claims.room, clinician.room);
  assert.match(claims.room, /^visit-/);
  assert.equal(claims.name, 'Ana Silva');
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
  assert.ok(claims.exp - claims.iat <= 600);
  assert.equal((await call(`/api/clinic/visits/${id}/admit`, { cookie: clinic })).status, 409, 'only once');

  // getToken on both sides while the visit runs.
  assert.equal(decodeToken((await (await call('/api/visit/token', { cookie: patient })).json()).token).claims.sub, 'patient');
  assert.equal((await call(`/api/clinic/visits/${id}/token`, { cookie: clinic })).status, 200);
  waiting.close();
  lobby.close();
});

test('a patient who closes the waiting page is no longer waiting', async () => {
  const clinic = await signIn();
  const { id, patient } = await newVisit(clinic);
  const waiting = await stream('/api/visit/events', patient);
  await waiting.next('waiting');
  assert.equal(visits.get(id).state, 'waiting');
  waiting.close();
  for (let i = 0; i < 50 && visits.get(id).state === 'waiting'; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(visits.get(id).state, 'scheduled');
  assert.equal((await call(`/api/clinic/visits/${id}/admit`, { cookie: clinic })).status, 409);
});

test('opening the link again signs the earlier patient session out', async () => {
  const clinic = await signIn();
  const { link, patient } = await newVisit(clinic);
  const again = await fetch(link.replace(/^http:\/\/[^/]+/, base), { redirect: 'manual' });
  assert.equal(again.status, 303);
  assert.equal((await call('/api/visit', { method: 'GET', cookie: patient })).status, 404);
});

test('ending a visit tells the patient, closes the room, and kills the link and tokens', async () => {
  const clinic = await signIn();
  const { id, link, patient } = await newVisit(clinic);
  const waiting = await stream('/api/visit/events', patient);
  await waiting.next('waiting');
  await call(`/api/clinic/visits/${id}/admit`, { cookie: clinic });
  await waiting.next('admitted');
  assert.equal((await call(`/api/clinic/visits/${id}/end`, { cookie: clinic })).status, 204);
  await waiting.next('ended');
  assert.deepEqual(closed, [visits.get(id).room]);
  assert.equal((await call('/api/visit/token', { cookie: patient })).status, 403);
  assert.equal((await call(`/api/clinic/visits/${id}/token`, { cookie: clinic })).status, 409);
  assert.equal((await fetch(link.replace(/^http:\/\/[^/]+/, base), { redirect: 'manual' })).status, 404);
  waiting.close();
});

test('webhook: the signature is checked on the raw body, repeats are ignored, times are kept', async () => {
  const clinic = await signIn();
  const { id } = await newVisit(clinic);
  const room = visits.get(id).room;
  const post = (body, signature) =>
    fetch(`${base}/webhooks/purpleume`, { method: 'POST', headers: { 'content-type': 'application/json', 'purpleume-signature': signature }, body });
  const event = (evId, type, created, data) => JSON.stringify({ id: evId, type, created, data: { room: { name: room }, ...data } });

  const started = event('evt_1', 'room.started', 1_700_000_000);
  assert.equal((await post(started, 't=1,v1=00')).status, 400);
  assert.equal((await post(started, signWebhook(started, webhookSecret))).status, 204);
  assert.equal(visits.get(id).startedAt, 1_700_000_000_000);

  const left = event('evt_2', 'participant.left', 1_700_000_100, { participant: { identity: 'patient' } });
  assert.equal((await post(left, signWebhook(left, webhookSecret))).status, 204);
  assert.equal(visits.get(id).patientLeftAt, 1_700_000_100_000);
  const joined = event('evt_3', 'participant.joined', 1_700_000_200, { participant: { identity: 'patient' } });
  await post(joined, signWebhook(joined, webhookSecret));
  assert.equal(visits.get(id).patientLeftAt, null);
  // The same delivery again does nothing.
  assert.equal((await post(left, signWebhook(left, webhookSecret))).status, 204);
  assert.equal(visits.get(id).patientLeftAt, null);

  const finished = event('evt_4', 'room.finished', 1_700_000_300);
  await post(finished, signWebhook(finished, webhookSecret));
  assert.equal(visits.get(id).finishedAt, 1_700_000_300_000);
});

test('without the secrets the API says what to set', async () => {
  const bare = createApp({ apiSecret: '', clinicianPasscode: 'short' }).listen(0);
  await new Promise((r) => bare.once('listening', r));
  const url = `http://127.0.0.1:${bare.address().port}`;
  const res = await fetch(`${url}/api/clinic/session`);
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  assert.equal((await fetch(`${url}/webhooks/purpleume`, { method: 'POST', body: '{}' })).status, 500);
  bare.close();
});
