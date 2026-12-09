import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { byId, guestPrefix } from '@/lib/invites';
import { kv } from '@/lib/kv';
import { rest } from '@/lib/purpleume';

// POST /api/invites/<id>/revoke: the link stops working, and the guests who
// came in through it are removed from the room.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const invite = await byId(kv(), (await params).id);
    if (!invite) return json({ error: 'no such invite' }, 404);
    // Your data first: from now on /api/join refuses the code, reconnects too.
    await kv().set(`invite:${invite.id}`, { ...invite, revoked: true });

    const removed: string[] = [];
    try {
      const page = await rest().participants.list(invite.room);
      for (const p of page.data.filter((p) => p.identity.startsWith(guestPrefix(invite)))) {
        try {
          await rest().participants.remove(invite.room, p.identity);
          removed.push(p.identity);
        } catch (err) {
          if ((err as { code?: string }).code !== 'not_found') throw err;
        }
      }
    } catch (err) {
      // not_found: nobody is in the room.
      if ((err as { code?: string }).code !== 'not_found') throw err;
    }
    return json({ revoked: true, removed });
  });
}
