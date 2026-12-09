import { AUCTIONEER_IDENTITY } from '@/lib/auction';
import { body, handle, json, passcodeMatches } from '@/lib/http';
import type { Person } from '@/lib/people';
import { cookieHeader } from '@/lib/session';

// POST /api/auctioneer/sign-in { passcode }: stands in for your staff sign-in.
export async function POST(request: Request) {
  return handle(async () => {
    if (!passcodeMatches('AUCTIONEER_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
    const auctioneer: Person = { role: 'auctioneer', identity: AUCTIONEER_IDENTITY };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(auctioneer) } });
  });
}
