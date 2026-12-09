import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { memberOf } from '@/lib/people';
import { accessToken } from '@/lib/purpleume';
import { doorOf, getSession, roomOf } from '@/lib/salon';

// Short, so that the SDK comes back here when it reconnects after it expires.
const TTL = 300;

// POST /api/sessions/<id>/token: a member's token for a session's room.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    // purpleume:excerpt start
    const member = await memberOf(request);
    if (!member) return json({ error: 'open your member link first' }, 401);
    // The membership, the session's time and its ban list are checked on every
    // request, so a reconnect after a lapse or a ban gets a 403.
    if (!member.active) return json({ error: 'your membership has ended' }, 403);
    const session = await getSession(kv(), (await params).id);
    if (!session) return json({ error: 'no such session' }, 404);
    if (session.banned.includes(member.id)) return json({ error: 'you were removed from this session' }, 403);
    const door = doorOf(session, Date.now());
    if (door !== 'open') return json({ error: door === 'not_yet' ? 'the doors open ten minutes before the start' : 'this session is over' }, 409);

    // Members watch and chat; those the host brought on may use the camera
    // and microphone too.
    const speaker = session.speakers.includes(member.id);
    const token = accessToken().mint({
      room: roomOf(session),
      identity: member.id,
      name: member.name,
      ttl: TTL,
      grants: speaker ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true } : { publish: false, subscribe: true, message: true },
    });
    return json({ token, speaker });
    // purpleume:excerpt end
  });
}
