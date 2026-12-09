import { canJoin, channelById } from '@/lib/channels';
import { handle, json } from '@/lib/http';
import { channelToken } from '@/lib/purpleume';
import { memberOfRequest } from '@/lib/session';

// POST /api/channels/<id>/token: a token for one channel, after checking the
// member's role. Asked again on every reconnect.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const member = memberOfRequest(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    const channel = channelById(id);
    if (!channel) return json({ error: 'no such channel' }, 404);
    if (!canJoin(member.role, channel)) return json({ error: 'this channel is for moderators' }, 403);
    return json({ token: channelToken(member, channel) });
  });
}
