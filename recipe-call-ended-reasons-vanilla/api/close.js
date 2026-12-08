// POST /api/close {"room": "...", "seat": "..."}
//
// A host ends the call for everyone: a sentence on the "end-reason" topic to
// all, then the REST API closes the room. Every page gets `disconnected` with
// reason "room_closed".
import { hostRequest, api, explain } from './host.js';
import { json } from './token.js';

export async function POST(request) {
  const r = await hostRequest(request);
  if (r.response) return r.response;
  await explain(r.room, 'The host ended the call for everyone.');
  try {
    await api().rooms.close(r.room);
  } catch (err) {
    if (err.code === 'not_found') return json({ error: 'the room is not open' }, 404);
    throw err;
  }
  return json({ closed: true });
}
