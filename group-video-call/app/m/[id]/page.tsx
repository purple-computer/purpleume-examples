import { notFound } from 'next/navigation';

import { roomOf } from '@/lib/meetings';

import { Meeting } from './meeting';

export const dynamic = 'force-dynamic';

// /m/<id>: the meeting link. An id this server did not make is a 404; the
// token route checks it again, since that check is the one that matters.
export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!roomOf(id)) notFound();
  return (
    <main className="wide">
      <Meeting id={id} />
    </main>
  );
}
