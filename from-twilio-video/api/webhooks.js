// POST /api/webhooks: purpleUMe's webhooks, in place of Twilio's room status
// callbacks. Set this URL as an endpoint in the purpleUMe dashboard and put
// the endpoint's signing secret (whsec_...) in PURPLEUME_WEBHOOK_SECRET.
//
// Twilio signed its callbacks with X-Twilio-Signature (your auth token over
// the URL and the form fields). purpleUMe signs the raw body: the
// Purpleume-Signature header, checked here before anything reads the JSON.
import { WebhookSignatureError, verifyWebhookRequest } from '@purpleume/server';

import { toStatusCallback } from './_status-callback.js';
import { json } from './_lib.js';

// Deliveries can repeat (retries, resends): remember the ids already handled.
// In memory, so per instance; use a unique index in your database instead.
const seen = new Set();
export function firstTime(id) {
  if (seen.has(id)) return false;
  if (seen.size > 10_000) seen.clear();
  seen.add(id);
  return true;
}

/**
 * Your Twilio status callback handler, unchanged: it reads the same fields.
 * Here it logs a line; yours updates your database. Answer quickly and do
 * slow work afterwards: purpleUMe waits 10 seconds for a 2xx.
 */
export async function onRoomEvent(p) {
  const who = p.ParticipantIdentity ? ` ${p.ParticipantIdentity}` : '';
  const track = p.TrackName ? ` ${p.TrackKind}/${p.TrackName}` : '';
  console.log(`[status callback] ${p.StatusCallbackEvent} ${p.RoomName}${who}${track}`);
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

  if (!firstTime(event.id)) return new Response(null, { status: 204 });
  const params = toStatusCallback(event);
  // New event types can appear at any time: answer 2xx and ignore them.
  if (params) await onRoomEvent(params);
  return new Response(null, { status: 204 });
}
