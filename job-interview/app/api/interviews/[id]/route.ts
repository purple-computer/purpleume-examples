import { handle, json } from '@/lib/http';
import { getInterview } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { interviewerOf } from '@/lib/session';

// GET /api/interviews/<id>: consent and recording state, for the interviewer page.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!interviewerOf(request)) return json({ error: 'sign in first' }, 401);
    const interview = await getInterview(kv(), (await params).id);
    if (!interview) return json({ error: 'no such interview' }, 404);
    return json({ consentAt: interview.consentAt, recording: interview.recording, finishedAt: interview.finishedAt });
  });
}
