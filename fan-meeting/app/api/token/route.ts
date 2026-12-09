import { handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { fanToken, ticketOfRequest } from '@/lib/meeting';

// POST /api/token: the fan's token, only while it is their turn.
export async function POST(request: Request) {
  return handle(async () => {
    const t = await ticketOfRequest(kv(), request);
    if (!t) return json({ error: 'redeem a ticket first' }, 401);
    const token = fanToken(t);
    if (!token) return json({ error: 'It is not your turn.' }, 403);
    return json({ token });
  });
}
