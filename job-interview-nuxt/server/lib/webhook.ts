// purpleUMe's webhook: the recorder showing up in the room, and the room's end.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import { RECORDER_IDENTITY } from '../../shared/utils/panel';
import { interviewOfRoom, save } from './interviews';
import type { Kv } from './kv';

export async function handleWebhook(rawBody: string, headers: HeadersLike, secret: string, kv: Kv, now?: Date): Promise<{ status: number; note: string }> {
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: an event id seen before is skipped.
  if (await kv.get(`event:${event.id}`)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  if (event.type === 'room.finished' || event.type === 'participant.joined') {
    const interview = await interviewOfRoom(kv, event.data.room.name);
    if (interview && event.type === 'room.finished') {
      // Everyone has left: the interview is over. The recorder, if it was in
      // the room, closes its files and reports to /api/recordings.
      await save(kv, { ...interview, finishedAt: event.created * 1000 });
      note = 'finished';
    } else if (interview && event.type === 'participant.joined' && event.data.participant.identity === RECORDER_IDENTITY) {
      if (interview.recording.state === 'starting') await save(kv, { ...interview, recording: { ...interview.recording, state: 'recording' } });
      note = 'recorder joined';
    }
  }
  // Remembered after it was applied: if applying failed, purpleUMe delivers it again.
  await kv.add(`event:${event.id}`, 1, 7 * 24 * 3600);
  return { status: 200, note };
}
