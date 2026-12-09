import type { Profile } from '@/lib/exchange';
import { handle } from '@/lib/http';
import { kv } from '@/lib/kv';
import { leave } from '@/lib/matcher';
import { sessionOf } from '@/lib/session';

// POST /api/leave: out of the queue and out of the session (Next partner, Stop).
export async function POST(request: Request) {
  return handle(async () => {
    const me = sessionOf<Profile>(request);
    if (me) await leave(kv(), me.id);
    return new Response(null, { status: 204 });
  });
}
