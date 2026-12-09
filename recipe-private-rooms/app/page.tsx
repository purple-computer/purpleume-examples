import Link from 'next/link';

import { currentUser } from '@/lib/current-user';
import { allGroups, isMember } from '@/lib/groups';
import { kv } from '@/lib/kv';
import { USERS } from '@/lib/users';

import { SignIn, SignOut } from './session-buttons';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const userId = await currentUser();
  if (!userId) {
    return (
      <main>
        <h1>Members-only rooms</h1>
        <p>Each group has a video room. Only its members get a token for it.</p>
        <SignIn />
      </main>
    );
  }
  const groups = await allGroups(kv());
  return (
    <main>
      <h1>Members-only rooms</h1>
      <p className="controls">
        Signed in as {USERS[userId]} <SignOut />
      </p>
      <ul className="groups">
        {groups.map((g) => (
          <li key={g.id}>
            <Link href={`/rooms/${g.id}`}>{g.title}</Link>{' '}
            <span className="muted">
              {isMember(g, userId) ? (g.owner === userId ? 'owner' : 'member') : 'not a member'} - members: {g.members.map((m) => USERS[m]).join(', ')}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
