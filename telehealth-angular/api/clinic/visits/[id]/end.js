// POST /api/clinic/visits/<id>/end: ends the visit. The status says ended, so
// no new token is minted, and closing the room disconnects both people.
import { clinicianOf, handle, json, rest, roomOf, segment } from '../../../_lib.js';
import { store } from '../../../_store.js';
import { forClinic } from '../../visits.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    if (!clinicianOf(request)) return json({ error: 'sign in as a clinician' }, 401);
    const id = segment(request, 4);
    const room = roomOf(id);
    if (!room) return json({ error: 'no such visit' }, 404);
    const result = await store().end(id, Date.now());
    if ('error' in result) return json({ error: 'no such visit' }, 404);
    try {
      await rest().rooms.close(room);
    } catch (err) {
      // not_found: nobody was in the room, or it has ended already.
      if (/** @type {{ code?: string }} */ (err).code !== 'not_found') throw err;
    }
    return json(forClinic(result.visit));
  });
}
