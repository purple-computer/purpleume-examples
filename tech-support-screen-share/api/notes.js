// POST /api/notes {"passcode", "ticket"}: the notes the webhook wrote on a
// ticket, newest first. Agents only.
import { allow, clientIp, json, passcodeOk } from './_lib.js';
import { TICKET_RE } from './session.js';
import { store } from './_store.js';

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const body = await request.json().catch(() => null);
  if (!passcodeOk(body?.passcode)) return json({ error: 'wrong agent passcode' }, 403);
  const ticket = typeof body?.ticket === 'string' && TICKET_RE.test(body.ticket) ? body.ticket.toUpperCase() : null;
  if (!ticket) return json({ error: 'ticket: 1 to 32 letters, digits or dashes' }, 400);
  return json({ notes: await store().notes(ticket) });
}
