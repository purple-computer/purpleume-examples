// POST /api/webhooks: purpleUMe's webhooks, in place of an Event Grid
// subscription. Set this URL as an endpoint in the purpleUMe dashboard and put
// the endpoint's signing secret (whsec_...) in PURPLEUME_WEBHOOK_SECRET.
//
// There is no SubscriptionValidationEvent to answer. Every delivery is signed:
// the Purpleume-Signature header, checked here before anything reads the JSON.
import { WebhookSignatureError, verifyWebhookRequest } from '@purpleume/server';

import { json } from './_lib.js';

// Deliveries can repeat (retries, resends): remember the ids already handled.
// In memory, so per instance; use a unique index in your database instead.
const seen = new Set();
function firstTime(id) {
  if (seen.has(id)) return false;
  if (seen.size > 10_000) seen.clear();
  seen.add(id);
  return true;
}

/** The Event Grid event type each purpleUMe event takes the place of. */
export const WAS = {
  'room.started': 'Microsoft.Communication.CallStarted',
  'room.finished': 'Microsoft.Communication.CallEnded',
  'participant.joined': 'Microsoft.Communication.CallParticipantAdded',
  'participant.left': 'Microsoft.Communication.CallParticipantRemoved',
};

/** Your handler: here it logs a line. Answer within 10 seconds and do slow work afterwards. */
export function onRoomEvent(event) {
  const { room, participant } = event.data;
  console.log(`[webhook] ${event.type} (was ${WAS[event.type]}) ${room.name}${participant ? ` ${participant.identity}` : ''}`);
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
  // Other event types are answered 2xx and ignored: new ones can appear at any time.
  if (WAS[event.type] && firstTime(event.id)) onRoomEvent(event);
  return new Response(null, { status: 204 });
}
