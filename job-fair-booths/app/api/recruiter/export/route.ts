import { open, talks, visitorOf } from '@/lib/fair';
import { handle, json } from '@/lib/http';

const cell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;

// GET /api/recruiter/export: the booth's finished talks with the notes, as CSV.
export async function GET(request: Request) {
  return handle(async () => {
    const r = visitorOf(request);
    if (r?.role !== 'recruiter') return json({ error: 'recruiters only' }, 403);
    const rows = (await talks()).filter((t) => !open(t) && t.booth === r.booth);
    const csv = [
      ['started', 'minutes', 'recruiter', 'candidate', 'field', 'notes'].map(cell).join(','),
      ...rows.map((t) => [new Date(t.startedAt).toISOString(), Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60_000), t.recruiterName, t.candidateName, t.candidateField, t.notes].map(cell).join(',')),
    ].join('\r\n');
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r.booth}-talks.csv"`, 'cache-control': 'no-store' } });
  });
}
