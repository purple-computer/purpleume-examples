import { handle, json } from '@/lib/http';
import { getInterview, save } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { startRecorder } from '@/lib/recorder';
import { interviewerOf } from '@/lib/session';

// POST /api/interviews/<id>/record: ask the Go recorder to join the room.
// Refused until the candidate's consent is stored.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!interviewerOf(request)) return json({ error: 'sign in first' }, 401);
    const interview = await getInterview(kv(), (await params).id);
    if (!interview) return json({ error: 'no such interview' }, 404);
    if (!interview.consentAt) return json({ error: 'the candidate has not agreed to be recorded' }, 409);
    if (interview.recording.state === 'starting' || interview.recording.state === 'recording') return json({ state: interview.recording.state });
    await save(kv(), { ...interview, recording: { state: 'starting', files: [] } });
    try {
      await startRecorder(interview.room);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await save(kv(), { ...interview, recording: { state: 'failed', files: [], error } });
      return json({ error: `the recorder did not start: ${error}` }, 502);
    }
    return json({ state: 'starting' });
  });
}
