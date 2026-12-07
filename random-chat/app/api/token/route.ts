import { handle, json, limited, mint, store, visitorId } from '@/lib/server';

// POST /api/token: a new token for the room of the visitor's current match.
// The SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
export async function POST(request: Request) {
  return handle(async () => {
    const id = await visitorId(false);
    if (!id) return json({ error: 'no match' }, 404);
    const slow = await limited(request, id, 'token', 30, 60);
    if (slow) return slow;

    const call = await store().call(id);
    if (!call) return json({ error: 'no match' }, 404);
    return json({ token: mint(call.room, id) });
  });
}
