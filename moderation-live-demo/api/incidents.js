// POST /api/incidents {"passcode", "room"}: the recent moderation incidents of
// the demo room, newest first, as purpleUMe recorded them. Metadata only:
// purpleUMe does not store video frames.
import { gate, json, roomOf } from './_lib.js';
import { rest } from './_rest.js';

export const LIMIT = 20;

/** What the page shows of one incident. */
export function view(i) {
  return {
    id: i.id,
    at: i.createdAt,
    identity: i.participant?.identity ?? null,
    source: i.track?.source ?? null,
    category: i.category,
    score: i.score,
    action: i.action,
  };
}

export async function POST(request) {
  const { response, body } = await gate(request);
  if (response) return response;
  const { room, error } = roomOf(body);
  if (error) return json({ error }, 400);
  const page = await rest().moderation.listIncidents({ room, limit: LIMIT });
  return json({ incidents: page.data.map(view) });
}
