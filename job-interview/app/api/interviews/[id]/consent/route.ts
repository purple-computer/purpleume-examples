import { handle, json } from '@/lib/http';
import { getInterview, isCandidateKey, save } from '@/lib/interviews';
import { kv } from '@/lib/kv';

// POST /api/interviews/<id>/consent {"key", "consent": true}: the candidate
// agrees to be recorded. Stored with the time; the recorder starts only after.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const interview = await getInterview(kv(), (await params).id);
    const body = await request.json().catch(() => null);
    if (!interview || !isCandidateKey(interview, body?.key)) return json({ error: 'no such interview' }, 404);
    if (body?.consent !== true) return json({ error: 'consent: true' }, 400);
    if (!interview.consentAt) await save(kv(), { ...interview, consentAt: Date.now() });
    return json({ ok: true });
  });
}
