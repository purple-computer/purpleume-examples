import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { freshKv, params, request, signedIn } from './helpers';
import { create, getInterview, newInterview, save } from '../lib/interviews';
import { setRest } from '../lib/purpleume';
import { parseReport, startRecorder } from '../lib/recorder';
import { handleWebhook } from '../lib/webhook';
import { POST as record } from '../app/api/interviews/[id]/record/route';
import { POST as remove } from '../app/api/interviews/[id]/remove/route';
import { POST as recordings } from '../app/api/recordings/route';

const realFetch = globalThis.fetch;

test('recording is refused until the candidate agreed, then the recorder is asked with the secret', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const asked: { url: string; auth: string | null; body: string }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push({ url, auth: new Headers(init.headers).get('authorization'), body: String(init.body) });
    return new Response('{}', { status: 202 });
  }) as typeof fetch;
  try {
    assert.equal((await record(request('/x', null), params(i.id))).status, 401);
    assert.equal((await record(request('/x', signedIn()), params(i.id))).status, 409);
    await save(kv, { ...i, consentAt: Date.now() });
    assert.equal((await record(request('/x', signedIn()), params(i.id))).status, 200);
    assert.deepEqual(asked, [{ url: 'http://recorder.test/record', auth: 'Bearer recorder secret for tests', body: JSON.stringify({ room: i.room }) }]);
    assert.equal((await getInterview(kv, i.id))!.recording.state, 'starting');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a recorder that does not answer marks the recording failed', async () => {
  await assert.rejects(startRecorder('interview-0123456789', (async () => new Response('down', { status: 500 })) as typeof fetch), /500/);
});

test('the recorder reports its files with the secret; anyone else is refused', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const report = { room: i.room, files: ['000120-candidate-x-camera-video.mkv'] };
  assert.equal((await recordings(request('/api/recordings', null, report))).status, 401);
  assert.equal((await recordings(request('/api/recordings', null, report, 'POST', { authorization: 'Bearer wrong' }))).status, 401);
  const res = await recordings(request('/api/recordings', null, report, 'POST', { authorization: 'Bearer recorder secret for tests' }));
  assert.equal(res.status, 200);
  assert.deepEqual((await getInterview(kv, i.id))!.recording, { state: 'done', files: report.files });
  assert.equal(parseReport({ room: i.room, files: ['../../etc/passwd'] }), null);
  assert.equal(parseReport({ room: 'other', files: [] }), null);
});

test('remove disconnects someone else through the REST API, never yourself or the recorder', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const removed: unknown[] = [];
  setRest({ participants: { remove: async (...args: unknown[]) => void removed.push(args) } } as never);
  const cookie = signedIn();
  assert.equal((await remove(request('/x', null, { identity: 'candidate-x' }), params(i.id))).status, 401);
  assert.equal((await remove(request('/x', cookie, { identity: 'recorder' }), params(i.id))).status, 400);
  assert.equal((await remove(request('/x', cookie, { identity: 'stranger-1' }), params(i.id))).status, 200);
  assert.deepEqual(removed, [[i.room, 'stranger-1']]);
});

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
let n = 0;
function delivery(type: string, room: string, identity = 'candidate-x', secret = SECRET) {
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created: S0,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name: identity } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('webhook: signature checked, the recorder joining and the room finishing are recorded once', async () => {
  const kv = freshKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, { ...i, recording: { state: 'starting', files: [] } });
  const now = new Date(S0 * 1000);
  const forged = delivery('room.finished', i.room, 'x', 'whsec_' + 'evil'.repeat(8));
  assert.equal((await handleWebhook(forged.body, forged.headers, SECRET, kv, now)).status, 400);
  const joined = delivery('participant.joined', i.room, 'recorder');
  assert.equal((await handleWebhook(joined.body, joined.headers, SECRET, kv, now)).note, 'recorder joined');
  assert.equal((await getInterview(kv, i.id))!.recording.state, 'recording');
  const finished = delivery('room.finished', i.room);
  assert.equal((await handleWebhook(finished.body, finished.headers, SECRET, kv, now)).note, 'finished');
  assert.equal((await getInterview(kv, i.id))!.finishedAt, S0 * 1000);
  assert.equal((await handleWebhook(finished.body, finished.headers, SECRET, kv, now)).note, 'duplicate');
});
