// The walkaround log: when each walkaround's room started and finished, from
// purpleUMe's webhooks. Here it is a line in the server's log; in your
// application, write it to the lead in your CRM.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { ConfigError } from './errors.js';
import { json } from './http.js';
import { ROOM_PREFIX } from './walkarounds.js';

export type LogLine = { event: string; room: string; at: string; minutes?: number };
export type Log = (line: LogLine) => void;

let log: Log = (line) => console.log(JSON.stringify(line));
/** For the tests. */
export function setLog(l: Log): void {
  log = l;
}

/** Verified on the raw body, before anything reads it as JSON. */
export async function webhook(request: Request): Promise<Response> {
  const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_WEBHOOK_SECRET (see .env.example).');
  const raw = await request.text();
  let event;
  try {
    event = verifyWebhookRequest(raw, request.headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return json({ error: 'bad signature' }, 401);
    throw err;
  }
  // Rooms of other apps in the same project are not walkarounds.
  if ((event.type === 'room.started' || event.type === 'room.finished') && event.data.room.name.startsWith(ROOM_PREFIX)) {
    log({
      event: event.type,
      room: event.data.room.name,
      at: new Date(event.created * 1000).toISOString(),
      minutes: event.type === 'room.finished' ? Math.round((event.data.usage?.durationSeconds ?? 0) / 60) : undefined,
    });
  }
  // Deliveries may repeat (same event.id): writing the same time twice is harmless here.
  return json({ ok: true });
}
