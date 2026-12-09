import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { patientOf } from '@/lib/people';
import { getVisit } from '@/lib/visits';

// GET /api/visits/<id>/status: the waiting room asks this every few seconds
// until the clinician has admitted the patient.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const patient = patientOf(request, id);
    if (!patient) return json({ error: 'check in first' }, 401);
    const visit = await getVisit(kv(), id);
    if (!visit) return json({ error: 'no such visit' }, 404);
    if (visit.patient !== patient.identity) return json({ error: 'someone else has checked in for this visit' }, 409);
    return json({ status: visit.status });
  });
}
