// POST /api/clinic/visits/<id>/token: the clinician's token for the visit's
// room, until the visit has ended.
import { accessToken, clinicianOf, handle, json, roomOf, segment } from '../../../_lib.js';
import { store } from '../../../_store.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const clinician = clinicianOf(request);
    if (!clinician) return json({ error: 'sign in as a clinician' }, 401);
    const id = segment(request, 4);
    const room = roomOf(id);
    const visit = room ? await store().get(id) : null;
    if (!room || !visit) return json({ error: 'no such visit' }, 404);
    if (visit.status === 'ended') return json({ error: 'this visit has ended' }, 410);
    const token = accessToken().mint({
      room,
      identity: clinician.identity,
      name: clinician.name,
      ttl: 600,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token });
  });
}
