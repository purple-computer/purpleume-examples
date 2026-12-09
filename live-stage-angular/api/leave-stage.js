// POST /api/leave-stage: a guest steps off the stage by themselves.
import { handle, limited, noContent, sendToAudience, viewerId } from './_lib.js';

/** @param {Request} request */
export async function POST(request) {
  return handle(async () => {
    const id = viewerId(request);
    if (!id) return noContent();
    const slow = await limited(request, id, 'leave', 10, 60);
    if (slow) return slow;

    await sendToAudience(id);
    return noContent();
  });
}
