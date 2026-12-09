import { handle, json } from '@/lib/http';
import { notFound, rest } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';
import { roomName, type Session } from '@/lib/wedding';

// POST /api/end: closes the ceremony room for everyone, the venue camera
// included. Guests' pages show that the stream has ended.
export async function POST(request: Request) {
  return handle(async () => {
    if (sessionOf<Session>(request)?.kind !== 'venue') return json({ error: 'sign in with the venue passcode' }, 403);
    try {
      await rest().rooms.close(roomName());
    } catch (err) {
      if (!notFound(err)) throw err;
      return json({ closed: false, note: 'the room was not open' });
    }
    return json({ closed: true });
  });
}
