import { clean, switchMatch } from '@/lib/event';
import { body, handle, json } from '@/lib/http';
import { isProducer } from '@/lib/producer';
import { notFound, rest } from '@/lib/purpleume';

// POST /api/producer/match { name }: puts the next match on air in a new room
// and closes the previous one. The pages follow within a few seconds; OBS
// needs the new WHIP token.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isProducer(request)) return json({ error: 'producer only' }, 403);
    const name = clean((await body(request)).name, 60);
    if (!name) return json({ error: 'name the match' }, 400);
    const { match, previous } = await switchMatch(name);
    if (previous) {
      try {
        await rest().rooms.close(previous.room);
      } catch (err) {
        if (!notFound(err)) throw err;
      }
    }
    return json({ match: { name: match.name, room: match.room } });
  });
}
