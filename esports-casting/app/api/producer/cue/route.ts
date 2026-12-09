import { CASTERS, clean, currentMatch } from '@/lib/event';
import { body, handle, json } from '@/lib/http';
import { isProducer } from '@/lib/producer';
import { notFound, rest } from '@/lib/purpleume';

// POST /api/producer/cue { text }: a cue line for the casters ("break in 30
// seconds"). Sent by the server to the casters only, so viewers never see it,
// and it arrives without `from`, so nobody in the room can fake one.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isProducer(request)) return json({ error: 'producer only' }, 403);
    const match = await currentMatch();
    if (!match) return json({ error: 'put a match on air first' }, 409);
    const text = clean((await body(request)).text, 200);
    if (!text) return json({ error: 'type a cue' }, 400);
    try {
      await rest().rooms.sendMessage(match.room, { topic: 'cue', payload: text, to: [...CASTERS] });
    } catch (err) {
      if (notFound(err)) return json({ error: 'no caster is in the room' }, 409);
      throw err;
    }
    return json({ sent: text });
  });
}
