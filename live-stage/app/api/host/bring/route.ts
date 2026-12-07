import { newStageIdentity } from '@/lib/store';
import { body, handle, isHost, json, limited, store } from '@/lib/server';

// POST /api/host/bring {viewer}: brings a viewer whose hand is up on stage.
// Their page notices within 2 seconds, asks /api/token for a token that can
// publish, and joins again with it. Signed-in host only.
export async function POST(request: Request) {
  return handle(async () => {
    if (!(await isHost())) return json({ error: 'sign in as the host' }, 401);
    const slow = await limited(request, 'host', 'host-change', 60, 60);
    if (slow) return slow;

    const viewer = (await body(request)).viewer;
    if (typeof viewer !== 'string' || !/^v-[0-9a-f-]{36}$/.test(viewer)) return json({ error: 'viewer is required' }, 400);
    const result = await store().bring(viewer, newStageIdentity(viewer));
    if (result.status === 'full') return json({ error: 'the stage is full' }, 409);
    if (result.status === 'not_raised') return json({ error: 'that hand is no longer up' }, 409);
    return new Response(null, { status: 204 });
  });
}
