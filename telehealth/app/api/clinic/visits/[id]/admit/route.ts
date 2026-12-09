import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { clinicianOf } from '@/lib/people';
import { admit, forClinic } from '@/lib/visits';

// POST /api/clinic/visits/<id>/admit: lets the waiting patient in. From now on
// the patient's token route answers with a token.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    const result = await admit(kv(), (await params).id, Date.now());
    if ('error' in result) {
      return result.error === 'missing' ? json({ error: 'no such visit' }, 404) : json({ error: 'nobody is waiting for this visit' }, 409);
    }
    return json(forClinic(result.visit));
  });
}
