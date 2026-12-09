import { createCall } from '@/lib/calls';
import { isHost } from '@/lib/host';
import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';

// POST /api/calls: the host starts a call and gets the guest's link.
export async function POST(request: Request) {
  return handle(async () => {
    if (!isHost(request)) return json({ error: 'sign in first' }, 401);
    const call = await createCall(kv());
    return json({ id: call.id, guestLink: `${new URL(request.url).origin}/call/${call.code}` });
  });
}
