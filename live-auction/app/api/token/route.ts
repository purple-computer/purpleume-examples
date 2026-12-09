import { ROOM } from '@/lib/auction';
import { handle, json } from '@/lib/http';
import { personOf } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';

export const TTL = 600;

// POST /api/token: the auctioneer publishes; bidders only watch. Neither
// sends room messages: bids go to POST /api/bid, and the server announces.
export async function POST(request: Request) {
  return handle(async () => {
    const person = personOf(request);
    if (!person) return json({ error: 'register first' }, 401);
    const token = accessToken().mint({
      room: ROOM,
      identity: person.identity,
      name: person.role === 'auctioneer' ? 'Auctioneer' : person.name,
      ttl: TTL,
      grants:
        person.role === 'auctioneer'
          ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false }
          : { publish: false, subscribe: true, sources: [], message: false },
    });
    return json({ token });
  });
}
