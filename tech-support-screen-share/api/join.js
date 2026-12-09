// POST /api/join {"code", "name"}: the customer types the code the agent
// read to them. The code works once and for ten minutes; the answer is a
// token for the agent's session room.
import { randomUUID } from 'node:crypto';

import { allow, clientIp, json, nameOf, seatFor } from './_lib.js';
import { store } from './_store.js';
import { mintFor } from './_tokens.js';

export const CODE_RE = /^\d{6}$/;

export async function POST(request) {
  // A million codes, ten minutes each, and this limit per address: guessing
  // one takes far longer than a code lives.
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const body = await request.json().catch(() => null);
  const code = typeof body?.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!CODE_RE.test(code)) return json({ error: 'code: the six digits the agent read to you' }, 400);
  const name = nameOf(body?.name);
  if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);

  // purpleume:excerpt start
  // The code works once: claimCode takes it out of the store as it reads it,
  // so a second person typing the same code gets nothing.
  const session = await store().claimCode(code);
  if (!session) return json({ error: 'This code is wrong, used or expired. Ask the agent for a new one.' }, 404);

  // The customer joins the agent's room. Their token sends a screen and a
  // microphone, receives the agent's voice and the pointer, and sends no
  // messages (see CUSTOMER_GRANTS).
  const identity = `customer-${randomUUID()}`;
  console.log(`[ticket ${session.ticket}] ${name} joined ${session.room} with a code`);
  return json({
    room: session.room,
    ticket: session.ticket,
    agentName: session.agentName,
    identity,
    seat: seatFor(session.room, identity),
    token: mintFor(session.room, identity, name),
  });
  // purpleume:excerpt end
}
