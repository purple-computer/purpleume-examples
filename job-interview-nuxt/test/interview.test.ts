// The plain functions in server/lib: sign-in, scheduling, both kinds of
// tokens, consent, scorecards, the summary and panel recipients.
import { AccessToken, decodeToken } from '@purpleume/server';
import { expect, test } from 'vitest';

import { giveConsent, saveScorecard, scheduleInterview } from '../server/lib/actions';
import { candidateKey, cleanScorecard, create, getInterview, newInterview, summary } from '../server/lib/interviews';
import { MemoryKv } from '../server/lib/kv';
import { interviewerFromValue, passcodeOk, sessionValue, type Interviewer } from '../server/lib/session';
import { interviewToken } from '../server/lib/tokens';
import { panelRecipients } from '../shared/utils/panel';
import { API_SECRET, INTERVIEWER_PASSCODE } from './secrets';

const tokens = new AccessToken({ apiSecret: API_SECRET });
const signedIn = (name = 'Ivy'): Interviewer => interviewerFromValue(API_SECRET, sessionValue(API_SECRET, name))!;

test('the passcode is checked, and the session cookie is signed', () => {
  expect(passcodeOk(API_SECRET, INTERVIEWER_PASSCODE, 'nope')).toBe(false);
  expect(passcodeOk(API_SECRET, INTERVIEWER_PASSCODE, INTERVIEWER_PASSCODE)).toBe(true);
  const value = sessionValue(API_SECRET, 'Ivy');
  expect(interviewerFromValue(API_SECRET, value)?.name).toBe('Ivy');
  expect(interviewerFromValue(API_SECRET, value.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')))).toBeNull();
  expect(interviewerFromValue(API_SECRET, value, Date.now() + 13 * 3600_000)).toBeNull();
});

test('only interviewers schedule; the candidate link carries a key that is not stored', async () => {
  const kv = new MemoryKv();
  expect((await scheduleInterview(kv, API_SECRET, null, { candidateName: 'Cy', position: 'Engineer' })).status).toBe(401);
  expect((await scheduleInterview(kv, API_SECRET, signedIn(), { candidateName: ' ', position: 'Engineer' })).status).toBe(400);
  const { body } = await scheduleInterview(kv, API_SECRET, signedIn(), { candidateName: 'Cy', position: 'Engineer' });
  const interview = (await getInterview(kv, String(body.id)))!;
  expect(body.candidateLink).toBe(`/i/${interview.id}#k=${candidateKey(API_SECRET, interview)}`);
  expect(JSON.stringify(interview)).not.toContain(candidateKey(API_SECRET, interview));
});

test('the candidate key gives a candidate token without messages; a signed-in interviewer gets panel chat', () => {
  const i = newInterview('Cy', 'Engineer');
  const cand = interviewToken(tokens, API_SECRET, i, null, candidateKey(API_SECRET, i));
  const c = decodeToken(String(cand.body.token)).claims;
  expect(c.room).toBe(i.room);
  expect(c.sub).toBe(`candidate-${i.id}`);
  expect(c.name).toBe('Cy');
  expect(c.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  expect(JSON.parse(c.metadata!)).toEqual({ role: 'candidate' });
  const me = signedIn('Ivy');
  const v = decodeToken(String(interviewToken(tokens, API_SECRET, i, me, undefined).body.token)).claims;
  expect(v.sub).toBe(me.id);
  expect(v.grants?.message).toBe(true);
  expect(JSON.parse(v.metadata!)).toEqual({ role: 'interviewer' });
});

test('no key, a wrong key, an unknown or finished interview: no token', () => {
  const i = newInterview('Cy', 'Engineer');
  expect(interviewToken(tokens, API_SECRET, i, null, undefined).status).toBe(403);
  expect(interviewToken(tokens, API_SECRET, i, null, candidateKey(API_SECRET, { id: '0000000000' })).status).toBe(403);
  expect(interviewToken(tokens, API_SECRET, null, null, candidateKey(API_SECRET, i)).status).toBe(404);
  expect(interviewToken(tokens, API_SECRET, { ...i, finishedAt: Date.now() }, null, candidateKey(API_SECRET, i)).status).toBe(410);
});

test('consent is stored with the candidate key only', async () => {
  const kv = new MemoryKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  expect((await giveConsent(kv, API_SECRET, i.id, { key: 'nope', consent: true })).status).toBe(404);
  expect((await giveConsent(kv, API_SECRET, i.id, { key: candidateKey(API_SECRET, i) })).status).toBe(400);
  expect((await giveConsent(kv, API_SECRET, i.id, { key: candidateKey(API_SECRET, i), consent: true })).status).toBe(200);
  expect((await getInterview(kv, i.id))!.consentAt).toBeTypeOf('number');
});

test('scorecards: each interviewer saves their own, values are checked, the summary averages', async () => {
  const kv = new MemoryKv();
  const i = newInterview('Cy', 'Engineer');
  await create(kv, i);
  expect((await saveScorecard(kv, null, i.id, { scores: {}, notes: '' })).status).toBe(401);
  expect((await saveScorecard(kv, signedIn(), i.id, { scores: { Communication: 9 }, notes: '' })).status).toBe(400);
  expect((await saveScorecard(kv, signedIn(), i.id, { scores: { Charm: 3 }, notes: '' })).status).toBe(400);
  await saveScorecard(kv, signedIn('Ivy'), i.id, { scores: { Communication: 4, 'Problem solving': 5 }, notes: 'Clear answers' });
  await saveScorecard(kv, signedIn('Max'), i.id, { scores: { Communication: 3 }, notes: '' });
  const saved = (await getInterview(kv, i.id))!;
  expect(Object.keys(saved.scorecards)).toHaveLength(2);
  const s = summary(saved);
  expect(s.Communication).toEqual({ average: 3.5, count: 2 });
  expect(s['Problem solving']).toEqual({ average: 5, count: 1 });
  expect(s.Collaboration).toEqual({ average: null, count: 0 });
  expect(cleanScorecard({ scores: {}, notes: 'x'.repeat(5001) }, 'Ivy')).toBeNull();
});

test('panel chat goes to the other interviewers only, and never to everyone', () => {
  const ids = ['candidate-0123456789', 'interviewer-a', 'interviewer-b', 'recorder'];
  expect(panelRecipients(ids, 'interviewer-a')).toEqual(['interviewer-b']);
  expect(panelRecipients(['candidate-0123456789', 'interviewer-a'], 'interviewer-a')).toBeNull();
});
