import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { getBooking, identityOf, isOnBooking } from '@/lib/bookings';
import { currentUser } from '@/lib/current-user';
import { kv } from '@/lib/kv';
import { USERS } from '@/lib/users';

import { When } from '../../when';
import { BookingRoom } from './booking-room';

export const dynamic = 'force-dynamic';

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUser();
  if (!userId) redirect('/');
  const booking = await getBooking(kv(), (await params).id);
  if (!booking || !isOnBooking(booking, userId)) notFound();
  const names = Object.fromEntries([booking.host, booking.client].map((u) => [identityOf(u), USERS[u]]));
  return (
    <main>
      <p>
        <Link href="/">Your bookings</Link>
      </p>
      <h1>
        <When ms={booking.startsAt} /> to <When ms={booking.endsAt} />
      </h1>
      <p>
        {USERS[booking.host]} with {USERS[booking.client]}
      </p>
      <BookingRoom id={booking.id} names={names} />
    </main>
  );
}
