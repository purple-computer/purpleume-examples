import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { currentUser } from '@/lib/current-user';
import { getGroup, isMember } from '@/lib/groups';
import { kv } from '@/lib/kv';
import { USERS } from '@/lib/users';
import type { Attendance } from '@/lib/webhook';

import { Call } from './call';
import { Members } from './members';

export const dynamic = 'force-dynamic';

// The same membership check as the token route. This one only keeps outsiders
// from seeing an empty call page; the token route is what keeps them out.
export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUser();
  if (!userId) redirect('/');
  const group = await getGroup(kv(), (await params).id);
  if (!group || !isMember(group, userId)) notFound();
  const owner = group.owner === userId;
  const attendance = owner ? await kv().list<Attendance>(`attendance:${group.id}`) : [];

  return (
    <main>
      <p>
        <Link href="/">All groups</Link>
      </p>
      <h1>{group.title}</h1>
      <Call groupId={group.id} />
      {owner && (
        <section className="side">
          <Members groupId={group.id} members={group.members} owner={group.owner} users={USERS} />
          <h2>Attendance</h2>
          {attendance.length === 0 ? (
            <p className="muted">Filled in from the participant.joined and participant.left webhooks.</p>
          ) : (
            <ul>
              {attendance.map((a, i) => (
                <li key={i}>
                  {new Date(a.at * 1000).toLocaleString()} {a.name ?? a.identity} {a.type}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
