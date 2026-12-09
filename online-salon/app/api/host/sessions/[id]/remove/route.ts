import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { rest } from '@/lib/purpleume';
import { removeWithBan } from '@/lib/remove';
import { updateSession } from '@/lib/salon';

// POST /api/host/sessions/<id>/remove { member }: removes a member from the
// session with a ban. purpleUMe keeps them out until their token expires; the
// ban list here refuses every new token for this session.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    const b = await body(request);
    if (typeof b.member !== 'string' || !b.member.startsWith('member-')) return json({ error: 'no such member' }, 404);
    const id = b.member;
    const session = await updateSession(kv(), (await params).id, (s) => ({ ...s, banned: [...new Set([...s.banned, id])], speakers: s.speakers.filter((x) => x !== id) }));
    if (!session) return json({ error: 'no such session' }, 404);
    await removeWithBan(rest(), session, id);
    return json({ banned: session.banned });
  });
}
