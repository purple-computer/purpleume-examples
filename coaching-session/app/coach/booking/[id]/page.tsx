import { isCoach, store } from '@/lib/server';

import { CoachingCall } from '../../../call';
import { NotesPanel } from './notes';

// The coach's page for one booking: the call, the attendance and the notes.
export default async function CoachBooking({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await isCoach())) {
    return (
      <main>
        <h1>Session</h1>
        <p>
          <a href="/coach">Sign in as the coach</a> first.
        </p>
      </main>
    );
  }
  const booking = /^[0-9a-f-]{36}$/.test(id) ? await store().booking(id) : null;
  return (
    <main>
      <h1>Session</h1>
      <CoachingCall bookingId={id} role="coach" />
      {booking?.status === 'paid' && <NotesPanel bookingId={id} initial={await store().notes(id)} />}
      <p className="footer">
        <a href="/coach">All slots</a>
      </p>
    </main>
  );
}
