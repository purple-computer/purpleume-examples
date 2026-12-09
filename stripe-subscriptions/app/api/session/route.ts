import { body, handle, json } from '@/lib/http';
import { kv } from '@/lib/kv';
import { cleanEmail, memberByEmail } from '@/lib/members';
import { MEMBER_COOKIE, type MemberSession } from '@/lib/people';
import { cookieHeader } from '@/lib/session';

// POST /api/session { email }: stands in for your sign-in. Anyone who types an
// email is signed in as it; your real sign-in checks who they are.
export async function POST(request: Request) {
  return handle(async () => {
    const email = cleanEmail((await body(request)).email);
    if (!email) return json({ error: 'enter an email address' }, 400);
    const member = await memberByEmail(kv(), email);
    const session: MemberSession = { member: member.id };
    return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(MEMBER_COOKIE, session) } });
  });
}

// DELETE /api/session: signs out.
export function DELETE() {
  return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader(MEMBER_COOKIE, null) } });
}
