// POST /api/leave: out of the queue and out of the current match, before
// looking for the next person or stopping. The page also sends it with
// navigator.sendBeacon when it is closed.
import { handle, store, visitor } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const { id } = visitor(request, false);
    if (id) await store().leave(id);
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
