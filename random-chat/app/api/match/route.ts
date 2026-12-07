import { clientIp, handle, json, limited, mint, store, visitorId } from '@/lib/server';

// POST /api/match: pairs the visitor with someone, or keeps them waiting. The
// page calls it about once a second while it waits. When a match is made, the
// answer carries a token for the new room; the browser never picks the room.
export async function POST(request: Request) {
  return handle(async () => {
    const id = (await visitorId(true))!;
    const slow = await limited(request, id, 'match', 90, 60);
    if (slow) return slow;

    const result = await store().match(id, clientIp(request));
    if (result.status === 'banned') return json({ status: 'banned' }, 403);
    if (result.status === 'waiting') return json({ status: 'waiting' });
    return json({ status: 'matched', token: mint(result.room, id) });
  });
}
