import { clientIp, handle, json, limited, mint, store, visitor } from '@/lib/server';

// POST /api/match: pairs the visitor with someone, or keeps them waiting. The
// page calls it about once a second while it waits. When a match is made, the
// answer carries a voice-only token for the new room.
export async function POST(request: Request) {
  return handle(async () => {
    const v = visitor(request, true)!;
    const headers: Record<string, string> = v.setCookie ? { 'set-cookie': v.setCookie } : {};
    const slow = await limited(request, v.id, 'match', 90, 60);
    if (slow) return slow;

    const result = await store().match(v.id, clientIp(request));
    if (result.status === 'banned') return json({ status: 'banned' }, 403, headers);
    if (result.status === 'waiting') return json({ status: 'waiting' }, 200, headers);
    return json({ status: 'matched', ...mint(result.room, v.id) }, 200, headers);
  });
}
