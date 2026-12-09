// Starting the recorder and its report, remove (with a fake REST client) and
// the webhook (signature, the recorder joining, the room finishing, repeats).
import { ApiError, signWebhook } from '@purpleume/server';
import { expect, test } from 'vitest';

import { removeParticipant, reportRecording, startRecording } from '../server/lib/actions';
import { create, getInterview, newInterview, save } from '../server/lib/interviews';
import { MemoryKv } from '../server/lib/kv';
import { fromRecorder, parseReport, startRecorder } from '../server/lib/recorder';
import { interviewerFromValue, sessionValue } from '../server/lib/session';
import { handleWebhook } from '../server/lib/webhook';
import { API_SECRET, RECORDER_SECRET, WEBHOOK_SECRET } from './secrets';

const settings = { url: 'http://recorder.test', secret: RECORDER_SECRET };
const me = interviewerFromValue(API_SECRET, sessionValue(API_SECRET, 'Ivy'))!;

test('recording is refused until the candidate agreed, then the recorder is asked with the secret', async () => {
  const kv = new MemoryKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const asked: { url: string; auth: string | null; body: string }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    asked.push({ url, auth: new Headers(init.headers).get('authorization'), body: String(init.body) });
    return new Response('{}', { status: 202 });
  }) as typeof fetch;
  expect((await startRecording(kv, settings, null, i.id, fake)).status).toBe(401);
  expect((await startRecording(kv, settings, me, i.id, fake)).status).toBe(409);
  await save(kv, { ...i, consentAt: Date.now() });
  expect((await startRecording(kv, settings, me, i.id, fake)).status).toBe(200);
  expect(asked).toEqual([{ url: 'http://recorder.test/record', auth: `Bearer ${RECORDER_SECRET}`, body: JSON.stringify({ room: i.room }) }]);
  expect((await getInterview(kv, i.id))!.recording.state).toBe('starting');
});

test('a recorder that does not answer marks the recording failed', async () => {
  const down = (async () => new Response('down', { status: 500 })) as typeof fetch;
  await expect(startRecorder(settings, 'interview-0123456789', down)).rejects.toThrow(/500/);
  const kv = new MemoryKv();
  const i = { ...newInterview('Cy', 'Engineer'), consentAt: Date.now() };
  await create(kv, i);
  expect((await startRecording(kv, settings, me, i.id, down)).status).toBe(502);
  expect((await getInterview(kv, i.id))!.recording.state).toBe('failed');
});

test('the recorder reports its files with the secret; anyone else is refused', async () => {
  const kv = new MemoryKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const report = { room: i.room, files: ['000120-candidate-x-camera-video.mkv'] };
  expect(fromRecorder(RECORDER_SECRET, undefined)).toBe(false);
  expect(fromRecorder(RECORDER_SECRET, 'Bearer wrong')).toBe(false);
  expect((await reportRecording(kv, false, report)).status).toBe(401);
  expect(fromRecorder(RECORDER_SECRET, `Bearer ${RECORDER_SECRET}`)).toBe(true);
  expect((await reportRecording(kv, true, report)).status).toBe(200);
  expect((await getInterview(kv, i.id))!.recording).toEqual({ state: 'done', files: report.files });
  expect(parseReport({ room: i.room, files: ['../../etc/passwd'] })).toBeNull();
  expect(parseReport({ room: 'other', files: [] })).toBeNull();
});

test('remove disconnects someone else through the REST API, never yourself or the recorder, without a ban', async () => {
  const kv = new MemoryKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  const removed: unknown[][] = [];
  const participants = { remove: async (...args: unknown[]) => void removed.push(args) } as never;
  expect((await removeParticipant(kv, participants, null, i.id, { identity: 'candidate-x' })).status).toBe(401);
  expect((await removeParticipant(kv, participants, me, i.id, { identity: 'recorder' })).status).toBe(400);
  expect((await removeParticipant(kv, participants, me, i.id, { identity: me.id })).status).toBe(400);
  expect((await removeParticipant(kv, participants, me, i.id, { identity: 'stranger-1' })).status).toBe(200);
  expect(removed).toEqual([[i.room, 'stranger-1']]);
  const gone = { remove: async () => Promise.reject(new ApiError({ status: 404, code: 'not_found', message: 'not found' })) } as never;
  expect((await removeParticipant(kv, gone, me, i.id, { identity: 'stranger-2' })).status).toBe(404);
});

const S0 = 1_900_000_000;
let n = 0;
function delivery(type: string, room: string, identity = 'candidate-x', secret = WEBHOOK_SECRET) {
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
  const kv = new MemoryKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, { ...i, recording: { state: 'starting', files: [] } });
  const now = new Date(S0 * 1000);
  const forged = delivery('room.finished', i.room, 'x', 'whsec_' + 'evil'.repeat(8));
  expect((await handleWebhook(forged.body, forged.headers, WEBHOOK_SECRET, kv, now)).status).toBe(400);
  const joined = delivery('participant.joined', i.room, 'recorder');
  expect((await handleWebhook(joined.body, joined.headers, WEBHOOK_SECRET, kv, now)).note).toBe('recorder joined');
  expect((await getInterview(kv, i.id))!.recording.state).toBe('recording');
  const finished = delivery('room.finished', i.room);
  expect((await handleWebhook(finished.body, finished.headers, WEBHOOK_SECRET, kv, now)).note).toBe('finished');
  expect((await getInterview(kv, i.id))!.finishedAt).toBe(S0 * 1000);
  expect((await handleWebhook(finished.body, finished.headers, WEBHOOK_SECRET, kv, now)).note).toBe('duplicate');
});
