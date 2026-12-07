import { body, handle, json, limited, store, viewerId } from '@/lib/server';

// POST /api/hand {raised}: raises or lowers the viewer's hand.
export async function POST(request: Request) {
  return handle(async () => {
    const id = await viewerId(false);
    if (!id) return json({ error: 'join first' }, 404);
    const slow = await limited(request, id, 'hand', 20, 60);
    if (slow) return slow;

    const viewer = await store().setHand(id, (await body(request)).raised === true);
    return json({ state: viewer.state });
  });
}
