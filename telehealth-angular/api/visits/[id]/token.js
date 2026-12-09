// POST /api/visits/<id>/token: the patient's token, and only once the
// clinician has admitted this patient. The waiting room lives here: a patient
// who edits the page or calls this early gets no token.
import { accessToken, handle, json, patientOf, roomOf, segment } from '../../_lib.js';
import { store } from '../../_store.js';

// Seconds a token is valid for joining. People already in the visit stay;
// the SDK asks for a new token through getToken when it reconnects.
export const TTL = 600;

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    // purpleume:excerpt start
    const id = segment(request, 3);
    const room = roomOf(id);
    if (!room) return json({ error: 'no such visit' }, 404);
    const patient = patientOf(request, id);
    if (!patient) return json({ error: 'check in first' }, 401);

    // The waiting room: no token until the clinician has pressed Admit for
    // this patient, and none after the visit has ended.
    const visit = await store().get(id);
    if (!visit || visit.patient !== patient.identity) return json({ error: 'not your visit' }, 403);
    if (visit.status === 'ended') return json({ error: 'this visit has ended' }, 410);
    if (visit.status !== 'admitted') return json({ error: 'please wait: the clinician has not admitted you yet' }, 403);

    const token = accessToken().mint({
      room, // from the signed visit id
      identity: patient.identity, // from the signed cookie
      name: patient.name,
      ttl: TTL,
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token });
    // purpleume:excerpt end
  });
}
