import { handle, json } from '@/lib/http';
import { roomOf } from '@/lib/meetings';
import { accessToken } from '@/lib/purpleume';
import { sessionOf } from '@/lib/session';

import type { Attendee } from '../join/route';

// Seconds a token is valid for joining. People already in the meeting stay;
// the SDK asks for a new token through getToken when it reconnects.
export const TTL = 600;

// POST /api/meetings/<id>/token: a token for the meeting's room, for the
// person who entered their name for this meeting.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const meeting = (await params).id;
    const room = roomOf(meeting);
    if (!room) return json({ error: 'no such meeting' }, 404);
    const attendee = sessionOf<Attendee>(request);
    if (!attendee) return json({ error: 'enter your name first' }, 401);
    // A cookie from another meeting does not open this one.
    if (attendee.meeting !== meeting) return json({ error: 'enter your name for this meeting' }, 403);

    const token = accessToken().mint({
      // Both from the server: the room from the signed meeting id, the
      // identity from the signed cookie.
      room,
      identity: attendee.identity,
      name: attendee.name,
      ttl: TTL,
      // Written out: a token without grants allows everything. Screen share
      // needs 'screen' in sources; nobody here sends messages.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
    });
    return json({ token });
    // purpleume:excerpt end
  });
}
