import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { kv } from '@/lib/kv';
import { getMember, hasAccess } from '@/lib/members';
import { MEMBER_COOKIE, type MemberSession } from '@/lib/people';
import { unseal } from '@/lib/session';

import { Live } from './live';

// A cheap check that sends non-members back to the pricing page. The token
// route checks again: it is the gate, this only spares them a failed join.
export default async function LivePage() {
  const session = unseal<MemberSession>(MEMBER_COOKIE, (await cookies()).get(MEMBER_COOKIE)?.value);
  const member = session ? await getMember(kv(), session.member) : null;
  if (!hasAccess(member)) redirect('/');
  return <Live plan={member.plan} />;
}
