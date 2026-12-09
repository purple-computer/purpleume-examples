import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { isHost } from '@/lib/people';
import { rest } from '@/lib/purpleume';
import { removeFromOpenSessions } from '@/lib/remove';
import { listSessions, setActive } from '@/lib/salon';

// POST /api/host/members/<id>/end: the membership ends. No more tokens, and
// out of any session that is open now. Your payment webhook does the same.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'hosts only' }, 401);
    const member = await setActive(kv(), (await params).id, false);
    if (!member) return json({ error: 'no such member' }, 404);
    await removeFromOpenSessions(rest(), await listSessions(kv()), member.id, Date.now());
    return json({ ended: member.id });
  });
}
