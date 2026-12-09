// POST /api/match: pairs the visitor with someone, or keeps them waiting. The
// page calls it about once a second while it waits. When a match is made, the
// answer carries a token for the new room; the browser never picks the room.
import { clientIp, handle, json, limited, mint, store, visitor } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const { id, setCookie } = visitor(request, true);
    /** @type {Record<string, string>} */
    const headers = setCookie ? { 'set-cookie': setCookie } : {};
    if (!id) return json({ error: 'no visitor' }, 400);
    const slow = await limited(request, id, 'match', 90, 60);
    if (slow) return slow;

    const result = await store().match(id, clientIp(request));
    if (result.status === 'banned') return json({ status: 'banned' }, 403, headers);
    if (result.status === 'waiting') return json({ status: 'waiting' }, 200, headers);
    return json({ status: 'matched', token: mint(result.room, id) }, 200, headers);
  });
}
