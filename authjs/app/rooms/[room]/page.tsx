import Link from 'next/link';
import { notFound } from 'next/navigation';

import { auth } from '@/auth';
import { accessOf, roomById } from '@/lib/access';

import { SignIn } from '../../sign-in';
import { Call } from './call';

// The room page: a sign-in form without a session, a refusal without room
// access, the call otherwise. The token route checks both again.
export default async function RoomPage({ params, searchParams }: { params: Promise<{ room: string }>; searchParams: Promise<{ error?: string }> }) {
  const { room: id } = await params;
  const room = roomById(id);
  if (!room) notFound();
  const session = await auth();
  if (!session?.user) {
    return (
      <main>
        <h1>{room.title}</h1>
        <p>Sign in to join this room.</p>
        <SignIn redirectTo={`/rooms/${room.id}`} failed={(await searchParams).error === 'signin'} />
      </main>
    );
  }
  const access = accessOf(session.user.email, room.id);
  return (
    <main>
      <p>
        <Link href="/">Your rooms</Link>
      </p>
      <h1>{room.title}</h1>
      {access ? (
        <Call room={room.id} publish={access.publish} />
      ) : (
        <p role="alert" id="no-access">
          {session.user.email} has no access to this room.
        </p>
      )}
    </main>
  );
}
