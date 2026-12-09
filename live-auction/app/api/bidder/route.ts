import { body, cleanName, handle, json } from '@/lib/http';
import type { Person } from '@/lib/people';
import { cookieHeader } from '@/lib/session';

// POST /api/bidder { name }: registers a bidder. It stands in for your
// registration (identity checks, a card on file, an approved limit).
export async function POST(request: Request) {
  return handle(async () => {
    const name = cleanName((await body(request)).name);
    if (!name) return json({ error: 'enter your name' }, 400);
    const bidder: Person = { role: 'bidder', identity: `b-${crypto.randomUUID()}`, name };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(bidder) } });
  });
}
