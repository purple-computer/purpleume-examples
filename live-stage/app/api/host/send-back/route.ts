import { sendToAudience } from '@/lib/stage';
import { body, handle, isHost, json, limited } from '@/lib/server';

// POST /api/host/send-back {viewer}: sends a guest back to the audience. The
// server removes their stage identity from the room; their page then joins
// again with a view-only token. Signed-in host only.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isHost())) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-change', 60, 60);
    if (slow) return slow;

    const viewer = (await body(request)).viewer;
    if (typeof viewer !== 'string' || !/^v-[0-9a-f-]{36}$/.test(viewer)) return json({ error: 'viewer is required' }, 400);
    await sendToAudience(viewer);
    return new Response(null, { status: 204 });
  });
}
