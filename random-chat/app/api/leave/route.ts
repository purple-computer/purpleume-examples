import { handle, store, visitorId } from '@/lib/server';

// POST /api/leave: out of the queue and out of the current match, before
// looking for the next person or stopping.
export async function POST() {
  return handle(async () => {
    const id = await visitorId(false);
    if (id) await store().leave(id);
    return new Response(null, { status: 204 });
  });
}
