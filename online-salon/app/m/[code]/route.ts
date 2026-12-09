import { handle } from '@/lib/http';
import { kv } from '@/lib/kv';
import { MEMBER_COOKIE } from '@/lib/people';
import { memberOfCode } from '@/lib/salon';
import { cookieHeader } from '@/lib/session';

// GET /m/<code>: a member's sign-in link, a stand-in for your sign-in. It puts
// the member in a signed cookie and sends them to the session calendar.
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const member = await memberOfCode(kv(), (await params).code);
    if (!member) return new Response('This link is not valid.', { status: 404 });
    return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': cookieHeader(MEMBER_COOKIE, { member: member.id }) } });
  });
}
