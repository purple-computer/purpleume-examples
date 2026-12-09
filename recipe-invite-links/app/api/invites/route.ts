import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { createInvite, parseNew } from '@/lib/invites';
import { kv } from '@/lib/kv';

// POST /api/invites {"title", "hours", "maxGuests", "kind"}: the host creates a link.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in as the host first' }, 401);
    const fields = parseNew(await request.json().catch(() => null));
    if ('error' in fields) return json({ error: fields.error }, 400);
    const invite = await createInvite(kv(), fields);
    return json({ id: invite.id, link: `${new URL(request.url).origin}/join/${invite.code}` });
  });
}
