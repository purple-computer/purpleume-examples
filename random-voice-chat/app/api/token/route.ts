import { handle, json, limited, mint, store, visitor } from '@/lib/server';

// POST /api/token: a new token for the room of the visitor's current match.
// The SDK asks for it (getToken) when it has to reconnect after the first
// token's 10 minutes are over.
export async function POST(request: Request) {
  return handle(async () => {
    const v = visitor(request, false);
    if (!v) return json({ error: 'no match' }, 404);
    const slow = await limited(request, v.id, 'token', 30, 60);
    if (slow) return slow;

    const call = await store().call(v.id);
    if (!call) return json({ error: 'no match' }, 404);
    return json({ token: mint(call.room, v.id).token });
  });
}
