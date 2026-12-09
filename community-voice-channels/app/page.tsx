import { cookies } from 'next/headers';

import { COOKIE, memberOf } from '@/lib/session';

import { Community } from './community';
import { SignIn } from './sign-in';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const member = memberOf((await cookies()).get(COOKIE)?.value);
  if (!member) {
    return (
      <main className="signin">
        <h1>Community voice channels</h1>
        <p>Pick a name to join the community. Moderators also type the moderator passcode.</p>
        <SignIn />
      </main>
    );
  }
  return <Community me={member} />;
}
