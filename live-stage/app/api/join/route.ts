import { body, cleanName, handle, json, limited, store, viewerId, viewerToken } from '@/lib/server';

// POST /api/join {name}: a viewer starts watching. The answer carries a token
// for the room; the server decides the room, the identity and what the token
// allows (view-only, unless the host has brought this viewer on stage).
export async function POST(request: Request) {
  return handle(async () => {
    const id = (await viewerId(true))!;
    const slow = await limited(request, id, 'join', 20, 60);
    if (slow) return slow;

    const viewer = await store().touch(id, cleanName((await body(request)).name));
    return json({ state: viewer.state, token: viewerToken(viewer) });
  });
}
