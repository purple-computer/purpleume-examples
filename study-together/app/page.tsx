import Link from 'next/link';

import { currentStudent } from '@/lib/current';
import { rest } from '@/lib/purpleume';
import { ROOMS, roomOf } from '@/lib/rooms';

import { SignIn, SignOut } from './sign-in';

export const dynamic = 'force-dynamic';

/** How many people are in each study room right now, from the REST API. */
async function counts(): Promise<Record<string, number> | null> {
  try {
    const live: Record<string, number> = {};
    // Only rooms with someone in them are listed: a room ends when the last person leaves.
    for await (const room of rest().rooms.listAll()) live[room.name] = room.participantCount;
    return live;
  } catch (err) {
    console.error('Could not list the rooms:', (err as Error).message);
    return null;
  }
}

export default async function Home() {
  const student = await currentStudent();
  const live = student ? await counts() : null;
  return (
    <main>
      <h1>Study together</h1>
      <p>Cameras on, microphones off, one timer for the whole room.</p>
      {!student ? (
        <SignIn />
      ) : (
        <>
          <p>
            Studying as <b>{student.name}</b>
            {student.goal && <> on &ldquo;{student.goal}&rdquo;</>}. <SignOut />
          </p>
          <ul className="rooms">
            {Object.entries(ROOMS).map(([id, title]) => (
              <li key={id}>
                <Link href={`/rooms/${id}`}>{title}</Link>{' '}
                <span className="muted">{live ? `${live[roomOf(id)!] ?? 0} studying` : ''}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
