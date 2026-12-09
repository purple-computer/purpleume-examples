import { visibleChannels } from '@/lib/channels';
import { handle, json } from '@/lib/http';
import { presence } from '@/lib/purpleume';
import { memberOfRequest } from '@/lib/session';

// GET /api/channels: the channels this member may see, whether they may
// speak in each, and who is in each one right now (from the REST API). The
// sidebar asks every few seconds.
export async function GET(request: Request) {
  return handle(async () => {
    const member = memberOfRequest(request);
    if (!member) return json({ error: 'sign in first' }, 401);
    const people = await presence(member);
    return json({
      channels: visibleChannels(member.role).map((c) => ({ id: c.id, name: c.name, canSpeak: c.speak.includes(member.role), members: people[c.id] ?? [] })),
    });
  });
}
