import { sendToAudience } from '@/lib/stage';
import { handle, limited, viewerId } from '@/lib/server';

// POST /api/leave-stage: a guest steps off the stage by themselves.
export async function POST(request: Request) {
  return handle(async () => {
    const id = await viewerId(false);
    if (!id) return new Response(null, { status: 204 });
    const slow = await limited(request, id, 'leave', 10, 60);
    if (slow) return slow;

    await sendToAudience(id);
    return new Response(null, { status: 204 });
  });
}
