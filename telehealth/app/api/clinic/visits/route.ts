import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { clinicianOf } from '@/lib/people';
import { createVisit, forClinic, listVisits } from '@/lib/visits';

// GET /api/clinic/visits: the visits, newest first, with who is waiting.
export async function GET(request: Request) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    return json({ visits: (await listVisits(kv())).map(forClinic), now: Date.now() });
  });
}

// POST /api/clinic/visits: a new visit and the link to send to the patient.
export async function POST(request: Request) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    return json(forClinic(await createVisit(kv(), Date.now())), 201);
  });
}
