import { ApiError } from '@purpleume/server';

import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { rest } from '@/lib/purpleume';
import { getMember, roomOf, updateSession } from '@/lib/salon';

// POST /api/host/sessions/<id>/stage { member, on }: brings a member on camera
// or takes them off. A token's grants are fixed, so the server tells the
// member's page on the topic "stage" to reconnect with a new token.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    const b = await body(request);
    const member = typeof b.member === 'string' ? await getMember(kv(), b.member) : null;
    if (!member) return json({ error: 'no such member' }, 404);
    const on = b.on === true;
    const session = await updateSession(kv(), (await params).id, (s) => ({
      ...s,
      speakers: on ? [...new Set([...s.speakers, member.id])] : s.speakers.filter((x) => x !== member.id),
    }));
    if (!session) return json({ error: 'no such session' }, 404);
    try {
      await rest().rooms.sendMessage(roomOf(session), { topic: 'stage', payload: JSON.stringify({ on }), to: [member.id] });
    } catch (err) {
      // not_found: the room is not open; the member gets the new grants when they join.
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    }
    return json({ speakers: session.speakers });
  });
}
