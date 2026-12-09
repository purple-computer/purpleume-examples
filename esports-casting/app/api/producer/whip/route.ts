import { currentMatch, FEED_IDENTITY } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { isProducer } from '@/lib/producer';
import { accessToken } from '@/lib/purpleume';

/** How long OBS can connect with one WHIP token: a series and a margin. */
export const WHIP_HOURS = 4;

// POST /api/producer/whip: the settings for the observer's OBS. The token is
// the stream key: OBS uses it each time it connects or reconnects, so it
// lasts hours, not minutes like the browser tokens.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isProducer(request)) return json({ error: 'producer only' }, 403);
    const match = await currentMatch();
    if (!match) return json({ error: 'put a match on air first' }, 409);
    const token = accessToken().mint({
      room: match.room,
      identity: FEED_IDENTITY, // one encoder at a time: a second one replaces the first
      name: 'Game feed',
      ttl: WHIP_HOURS * 3600,
      grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
    });
    return json({ server: 'https://global.rtc.purpleume.com/whip', token, hours: WHIP_HOURS });
  });
}
