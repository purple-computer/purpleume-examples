import { handle, store, visitor } from '@/lib/server';

// POST /api/leave: out of the queue and out of the current match, before
// looking for the next person or stopping.
export async function POST(request: Request) {
  return handle(async () => {
    const v = visitor(request, false);
    if (v) await store().leave(v.id);
    return new Response(null, { status: 204 });
  });
}
