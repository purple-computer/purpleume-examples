import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { CLINICIAN_IDENTITY, clinicianOf } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { getVisit, roomOf, TOKEN_TTL } from '@/lib/visits';

// POST /api/clinic/visits/<id>/token: the clinician's token for the visit's
// room. The clinician may join before admitting the patient.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    const visit = await getVisit(kv(), (await params).id);
    if (!visit) return json({ error: 'no such visit' }, 404);
    if (visit.status === 'ended') return json({ error: 'this visit has ended' }, 410);
    const token = accessToken().mint({
      room: roomOf(visit.id),
      identity: CLINICIAN_IDENTITY,
      name: 'Clinician',
      ttl: TOKEN_TTL,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    });
    return json({ token });
  });
}
