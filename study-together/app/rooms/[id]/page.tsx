import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { currentStudent } from '@/lib/current';
import { ROOMS, roomOf } from '@/lib/rooms';

import { StudyRoom } from './study-room';

export const dynamic = 'force-dynamic';

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!roomOf(id)) notFound();
  if (!(await currentStudent())) redirect('/');
  return (
    <main className="wide">
      <p>
        <Link href="/">All rooms</Link>
      </p>
      <h1>{ROOMS[id]}</h1>
      <StudyRoom id={id} />
    </main>
  );
}
