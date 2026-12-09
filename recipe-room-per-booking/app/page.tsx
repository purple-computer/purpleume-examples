import Link from 'next/link';

import { allBookings, isOnBooking, windowOf } from '@/lib/bookings';
import { currentUser } from '@/lib/current-user';
import { kv } from '@/lib/kv';
import { TUTOR, USERS } from '@/lib/users';

import { BookingForm } from './booking-form';
import { SignIn, SignOut } from './session-buttons';
import { When } from './when';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const userId = await currentUser();
  if (!userId) {
    return (
      <main>
        <h1>Booked video calls</h1>
        <p>Clients book the tutor. Each booking has its own room, open from ten minutes before the start until the end.</p>
        <SignIn />
      </main>
    );
  }
  const now = Date.now();
  const mine = (await allBookings(kv())).filter((b) => isOnBooking(b, userId)).sort((a, b) => a.startsAt - b.startsAt);
  return (
    <main>
      <h1>Booked video calls</h1>
      <p className="controls">
        Signed in as {USERS[userId]} <SignOut />
      </p>
      {userId !== TUTOR && <BookingForm />}
      <h2>Your bookings</h2>
      <ul className="groups">
        {mine.map((b) => (
          <li key={b.id}>
            <Link href={`/bookings/${b.id}`}>
              <When ms={b.startsAt} /> with {USERS[userId === b.host ? b.client : b.host]}
            </Link>{' '}
            <span className="muted">{windowOf(b, now)}</span>
          </li>
        ))}
      </ul>
      {mine.length === 0 && <p className="muted">No bookings yet.</p>}
    </main>
  );
}
