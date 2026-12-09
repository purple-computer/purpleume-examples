// POST /api/webhooks: purpleUMe's webhooks. Set this URL as an endpoint in
// the dashboard, choose room.finished, and put the endpoint's signing secret
// (whsec_...) in PURPLEUME_WEBHOOK_SECRET.
//
// When a session's room ends, a note goes on the ticket: when, how long,
// and how many people. The signature is checked on the raw body before
// anything reads the JSON.
import { WebhookSignatureError, verifyWebhookRequest } from '@purpleume/server';

import { json } from './_lib.js';
import { store } from './_store.js';

/** The ticket id in a session room's name (see api/session.js), or null. */
export function ticketOf(room) {
  const m = /^ticket-([a-z0-9-]{1,32})-[0-9a-f]{12}$/.exec(room ?? '');
  return m ? m[1].toUpperCase() : null;
}

/** The note of a room.finished event, or null for other events and other rooms. */
export function noteOf(event) {
  if (event.type !== 'room.finished') return null;
  const ticket = ticketOf(event.data?.room?.name);
  if (!ticket) return null;
  const usage = event.data.usage ?? {};
  const seconds = usage.durationSeconds ?? 0;
  const length = seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
  return {
    ticket,
    note: {
      at: new Date(event.created * 1000).toISOString(),
      room: event.data.room.name,
      durationSeconds: usage.durationSeconds ?? null,
      peakParticipants: usage.peakParticipants ?? null,
      text: `Screen share session ended after ${length}${usage.peakParticipants ? `, ${usage.peakParticipants} people` : ''}.`,
    },
  };
}

export async function POST(request) {
  const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_WEBHOOK_SECRET on the server' }, 500);
  }

  // The raw bytes: a body parsed and serialised again does not verify.
  const raw = Buffer.from(await request.arrayBuffer());
  let event;
  try {
    event = verifyWebhookRequest(raw, request.headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return json({ error: 'bad signature' }, 400);
    throw err;
  }

  // Deliveries can repeat (retries, resends): each event id counts once.
  if (!(await store().firstTime(event.id))) return new Response(null, { status: 204 });
  const n = noteOf(event);
  // New event types can appear at any time: answer 2xx and ignore them.
  if (n) {
    await store().addNote(n.ticket, n.note);
    console.log(`[ticket ${n.ticket}] ${n.note.text}`);
  }
  return new Response(null, { status: 204 });
}
