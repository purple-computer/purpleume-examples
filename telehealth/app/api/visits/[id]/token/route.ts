import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { patientOf } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { getVisit, roomOf, TOKEN_TTL } from '@/lib/visits';

// POST /api/visits/<id>/token: the patient's token, and only once the
// clinician has admitted this patient. The waiting room lives here: a patient
// who edits the page or calls this early gets no token.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const { id } = await params;
    const patient = patientOf(request, id);
    if (!patient) return json({ error: 'check in first' }, 401);

    // No token until the clinician has pressed Admit for this patient, and
    // none after the visit has ended.
    const visit = await getVisit(kv(), id);
    if (!visit || visit.patient !== patient.identity) return json({ error: 'not your visit' }, 403);
    if (visit.status === 'ended') return json({ error: 'this visit has ended' }, 410);
    if (visit.status !== 'admitted') return json({ error: 'please wait: the clinician has not admitted you yet' }, 403);

    const token = accessToken().mint({
      room: roomOf(visit.id), // one room per visit, named by the server
      identity: patient.identity, // from the signed cookie
      name: patient.name,
      ttl: TOKEN_TTL,
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    });
    return json({ token });
    // purpleume:excerpt end
  });
}
