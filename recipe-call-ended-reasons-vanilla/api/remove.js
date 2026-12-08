// POST /api/remove {"room": "...", "seat": "...", "identity": "...", "note"?: "..."}
//
// A host removes someone. Your server first sends them a sentence on the
// "end-reason" topic, then removes them with the REST API. Their page gets
// `disconnected` with reason "kicked" and shows the sentence; everyone else
// gets `participantLeft` with reason "kicked".
import { hostRequest, api, explain } from './host.js';
import { json } from './token.js';

const IDENTITY_RE = /^(guest|host)-[0-9a-f-]{36}$/;

export async function POST(request) {
  const r = await hostRequest(request);
  if (r.response) return r.response;
  const { room, host, body } = r;
  const identity = body.identity;
  if (typeof identity !== 'string' || !IDENTITY_RE.test(identity)) return json({ error: 'identity: not a participant of this sample' }, 400);
  if (identity === host) return json({ error: 'use Leave to leave' }, 400);
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : 'A host removed you from the call.';

  await explain(room, note, [identity]);
  try {
    // With { ban: true } the identity could not come back until its tokens
    // expire. This sample makes a new identity per join, so a ban would not
    // keep the person out; with your own user ids it would.
    await api().participants.remove(room, identity);
  } catch (err) {
    if (err.code === 'not_found') return json({ error: 'not in the room' }, 404);
    throw err;
  }
  return json({ removed: identity });
}
