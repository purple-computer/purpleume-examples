import { areMatched } from '@/lib/users';
import { handle, json, limited, requireUser, store, view } from '@/lib/server';

// GET /api/call: the signed-in user's latest call. The page asks once a
// second, which is also how the server knows the user is still there and how
// a call rings on the other side.
export async function GET(request: Request) {
  return handle(async () => {
    const me = await requireUser();
    if (me instanceof Response) return me;
    const slow = await limited(request, me.id, 'poll', 150, 60);
    if (slow) return slow;
    return json({ call: view(await store().poll(me.id), me) });
  });
}

// POST /api/call { "to": "sam" }: calls someone the user is matched with.
// The server makes a new room for the call; the browser never picks one.
export async function POST(request: Request) {
  return handle(async () => {
    const me = await requireUser();
    if (me instanceof Response) return me;
    const slow = await limited(request, me.id, 'call', 10, 60);
    if (slow) return slow;

    const body = await request.json().catch(() => null);
    const to = body && typeof body.to === 'string' ? body.to : '';
    // Your matching decides who may call whom.
    if (!areMatched(me.id, to)) return json({ error: 'you can only call your matches' }, 403);

    const result = await store().start(me.id, to);
    if (!result.ok) return json({ error: result.reason }, 409);
    return json({ call: view(result.call, me) });
  });
}
