import { handle, json } from '@/lib/http';
import { interviewOfRoom, save } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { fromRecorder, parseReport } from '@/lib/recorder';

// POST /api/recordings {"room", "files", "error"?}: the recorder reports that
// it left the room and closed its files. Only the recorder has the secret.
export async function POST(request: Request) {
  return handle(async () => {
    if (!fromRecorder(request)) return json({ error: 'unauthorized' }, 401);
    const report = parseReport(await request.json().catch(() => null));
    if (!report) return json({ error: 'room and files' }, 400);
    const interview = await interviewOfRoom(kv(), report.room);
    if (!interview) return json({ error: 'no such interview' }, 404);
    const state = report.error && report.files.length === 0 ? 'failed' : 'done';
    await save(kv(), { ...interview, recording: { state, files: report.files, ...(report.error ? { error: report.error } : {}) } });
    return json({ ok: true });
  });
}
