import { currentMatch, isCaster } from '@/lib/event';
import { body, handle, json } from '@/lib/http';
import { isProducer } from '@/lib/producer';
import { notFound, rest } from '@/lib/purpleume';

// POST /api/producer/mute { caster, muted }: mutes or unmutes a caster's
// microphone from the server, for a cough or crosstalk. Only the server can
// lift this mute; it holds until the room closes even if the caster rejoins.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isProducer(request)) return json({ error: 'producer only' }, 403);
    const match = await currentMatch();
    if (!match) return json({ error: 'put a match on air first' }, 409);
    const input = await body(request);
    if (!isCaster(input.caster) || typeof input.muted !== 'boolean') return json({ error: 'send { caster, muted }' }, 400);
    try {
      await rest().participants.mute(match.room, input.caster, { muted: input.muted, sources: ['microphone'] });
    } catch (err) {
      if (notFound(err)) return json({ error: `${input.caster} is not in the room` }, 409);
      throw err;
    }
    return json({ caster: input.caster, muted: input.muted });
  });
}
