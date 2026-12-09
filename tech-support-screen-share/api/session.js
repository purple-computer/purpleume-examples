// POST /api/session {"passcode", "ticket", "name"}: an agent opens a support
// session for a ticket. The answer is the six-digit code to read to the
// customer, and the agent's token for the session's room.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';

import { allow, clientIp, json, nameOf, passcodeOk, seatFor } from './_lib.js';
import { CODE_SECONDS, store } from './_store.js';
import { mintFor } from './_tokens.js';

// Ticket ids of your help desk, such as T-1042.
export const TICKET_RE = /^[A-Za-z0-9-]{1,32}$/;

/** Six digits, leading zeros kept. */
export function newCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const body = await request.json().catch(() => null);
  // A stand-in for your help desk sign-in.
  if (!passcodeOk(body?.passcode)) return json({ error: 'wrong agent passcode' }, 403);
  const ticket = typeof body?.ticket === 'string' && TICKET_RE.test(body.ticket.trim()) ? body.ticket.trim().toUpperCase() : null;
  if (!ticket) return json({ error: 'ticket: 1 to 32 letters, digits or dashes' }, 400);
  const name = nameOf(body?.name);
  if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);

  // A room of its own for each session: the ticket id, then random letters,
  // so nobody can guess it from the ticket.
  const room = `ticket-${ticket.toLowerCase()}-${randomBytes(6).toString('hex')}`;
  const identity = `agent-${randomUUID()}`;
  const session = { room, ticket, agent: identity, agentName: name };
  let code;
  for (let i = 0; i < 5 && !code; i++) {
    const c = newCode();
    if (await store().putCode(c, session)) code = c;
  }
  if (!code) return json({ error: 'no free code, try again' }, 503);

  return json({ code, expiresIn: CODE_SECONDS, room, ticket, identity, seat: seatFor(room, identity), token: mintFor(room, identity, name) });
}
