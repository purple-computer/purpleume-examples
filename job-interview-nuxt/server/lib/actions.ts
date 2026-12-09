// What the interview routes decide, with no Nuxt or h3 in it, so the tests
// call it directly. Each function answers { status, body }; the files in
// server/api are the routes around them.
import { ApiError, type PurpleumeClient } from '@purpleume/server';

import { RECORDER_IDENTITY } from '../../shared/utils/panel';
import { candidateKey, cleanScorecard, cleanText, create, getInterview, interviewOfRoom, isCandidateKey, newInterview, save } from './interviews';
import type { Kv } from './kv';
import { parseReport, startRecorder, type RecorderSettings } from './recorder';
import type { Interviewer } from './session';
import type { Answer } from './tokens';

const SIGN_IN = { status: 401, body: { error: 'sign in first' } };
const NO_SUCH = { status: 404, body: { error: 'no such interview' } };

/** POST /api/interviews {"candidateName", "position"}: the answer carries the candidate's link; the key in it is not stored. */
export async function scheduleInterview(kv: Kv, secret: string, interviewer: Interviewer | null, body: unknown): Promise<Answer> {
  if (!interviewer) return SIGN_IN;
  const b = (body ?? {}) as Record<string, unknown>;
  const candidateName = cleanText(b.candidateName, 80);
  const position = cleanText(b.position, 80);
  if (!candidateName || !position) return { status: 400, body: { error: 'candidate name and position: 1 to 80 characters' } };
  const interview = newInterview(candidateName, position);
  await create(kv, interview);
  return { status: 200, body: { id: interview.id, candidateLink: `/i/${interview.id}#k=${candidateKey(secret, interview)}` } };
}

/** POST /api/interviews/<id>/consent {"key", "consent": true}: stored with the time; the recorder starts only after. */
export async function giveConsent(kv: Kv, secret: string, id: string, body: unknown): Promise<Answer> {
  const interview = await getInterview(kv, id);
  const b = (body ?? {}) as Record<string, unknown>;
  if (!interview || !isCandidateKey(secret, interview, b.key)) return NO_SUCH;
  if (b.consent !== true) return { status: 400, body: { error: 'consent: true' } };
  if (!interview.consentAt) await save(kv, { ...interview, consentAt: Date.now() });
  return { status: 200, body: { ok: true } };
}

/** PUT /api/interviews/<id>/scorecard {"scores", "notes"}: the signed-in interviewer's own card. */
export async function saveScorecard(kv: Kv, interviewer: Interviewer | null, id: string, body: unknown): Promise<Answer> {
  if (!interviewer) return SIGN_IN;
  if (!(await getInterview(kv, id))) return NO_SUCH;
  const card = cleanScorecard(body, interviewer.name);
  if (!card) return { status: 400, body: { error: 'scores: 1 to 5 for known criteria; notes: up to 5,000 characters' } };
  // Read again just before writing: other interviewers save their own cards meanwhile.
  const fresh = (await getInterview(kv, id))!;
  await save(kv, { ...fresh, scorecards: { ...fresh.scorecards, [interviewer.id]: card } });
  return { status: 200, body: { savedAt: card.updatedAt } };
}

/** POST /api/interviews/<id>/record: asks the Go recorder to join. Refused until the candidate's consent is stored. */
export async function startRecording(kv: Kv, settings: RecorderSettings, interviewer: Interviewer | null, id: string, fetchImpl: typeof fetch = fetch): Promise<Answer> {
  if (!interviewer) return SIGN_IN;
  const interview = await getInterview(kv, id);
  if (!interview) return NO_SUCH;
  if (!interview.consentAt) return { status: 409, body: { error: 'the candidate has not agreed to be recorded' } };
  if (interview.recording.state === 'starting' || interview.recording.state === 'recording') return { status: 200, body: { state: interview.recording.state } };
  await save(kv, { ...interview, recording: { state: 'starting', files: [] } });
  try {
    await startRecorder(settings, interview.room, fetchImpl);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await save(kv, { ...interview, recording: { state: 'failed', files: [], error } });
    return { status: 502, body: { error: `the recorder did not start: ${error}` } };
  }
  return { status: 200, body: { state: 'starting' } };
}

/** POST /api/recordings {"room", "files", "error"?}: the recorder left the room and closed its files. */
export async function reportRecording(kv: Kv, fromRecorder: boolean, body: unknown): Promise<Answer> {
  if (!fromRecorder) return { status: 401, body: { error: 'unauthorized' } };
  const report = parseReport(body);
  if (!report) return { status: 400, body: { error: 'room and files' } };
  const interview = await interviewOfRoom(kv, report.room);
  if (!interview) return NO_SUCH;
  const state = report.error && report.files.length === 0 ? 'failed' : 'done';
  await save(kv, { ...interview, recording: { state, files: report.files, ...(report.error ? { error: report.error } : {}) } });
  return { status: 200, body: { ok: true } };
}

export type Participants = Pick<PurpleumeClient['participants'], 'remove'>;

/** POST /api/interviews/<id>/remove {"identity"}: without a ban, so a candidate removed by mistake can join again. */
export async function removeParticipant(kv: Kv, participants: Participants, interviewer: Interviewer | null, id: string, body: unknown): Promise<Answer> {
  if (!interviewer) return SIGN_IN;
  const interview = await getInterview(kv, id);
  if (!interview) return NO_SUCH;
  const identity = ((body ?? {}) as Record<string, unknown>).identity;
  if (typeof identity !== 'string' || !/^[\w.:@-]{1,128}$/.test(identity) || identity === interviewer.id || identity === RECORDER_IDENTITY) {
    return { status: 400, body: { error: 'identity: someone else in the room' } };
  }
  try {
    await participants.remove(interview.room, identity);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return { status: 404, body: { error: 'not in the room' } };
    throw err;
  }
  return { status: 200, body: { removed: identity } };
}
