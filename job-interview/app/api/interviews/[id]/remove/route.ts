import { ApiError } from '@purpleume/server';

import { handle, json } from '@/lib/http';
import { getInterview } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { RECORDER_IDENTITY } from '@/lib/panel';
import { rest } from '@/lib/purpleume';
import { interviewerOf } from '@/lib/session';

// POST /api/interviews/<id>/remove {"identity"}: disconnect someone who
// joined the wrong interview. Without a ban: the candidate may come back.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const interviewer = interviewerOf(request);
    if (!interviewer) return json({ error: 'sign in first' }, 401);
    const interview = await getInterview(kv(), (await params).id);
    if (!interview) return json({ error: 'no such interview' }, 404);
    const body = await request.json().catch(() => null);
    const identity = body?.identity;
    if (typeof identity !== 'string' || !/^[\w.:@-]{1,128}$/.test(identity) || identity === interviewer.id || identity === RECORDER_IDENTITY) {
      return json({ error: 'identity: someone else in the room' }, 400);
    }
    try {
      await rest().participants.remove(interview.room, identity);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not in the room' }, 404);
      throw err;
    }
    return json({ removed: identity });
  });
}
