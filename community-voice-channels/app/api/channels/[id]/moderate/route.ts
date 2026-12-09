import { ApiError, isValidIdentity } from '@purpleume/server';

import { channelById } from '@/lib/channels';
import { handle, json } from '@/lib/http';
import { ACTIONS, moderate, type Action } from '@/lib/purpleume';
import { memberOfRequest } from '@/lib/session';

// POST /api/channels/<id>/moderate {"identity", "action"}: mute, unmute,
// remove or ban a member in a channel. Moderators only.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const member = memberOfRequest(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    if (member.role !== 'moderator') return json({ error: 'moderators only' }, 403);
    const channel = channelById(id);
    if (!channel) return json({ error: 'no such channel' }, 404);
    const body = await request.json().catch(() => null);
    const action = body?.action as Action;
    if (!ACTIONS.includes(action)) return json({ error: 'action: mute, unmute, remove or ban' }, 400);
    if (typeof body?.identity !== 'string' || !isValidIdentity(body.identity)) return json({ error: 'identity missing' }, 400);
    if (body.identity === member.identity) return json({ error: 'not on yourself' }, 400);
    try {
      await moderate(channel, body.identity, action);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'they are not in this channel any more' }, 404);
      throw err;
    }
    return json({ ok: true });
  });
}
