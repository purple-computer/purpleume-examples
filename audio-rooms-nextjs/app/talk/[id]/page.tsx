import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';

import { HOST_COOKIE, isHostValue, LISTENER_COOKIE, listenerOf } from '@/lib/session';
import { cleanTopic, roomOf } from '@/lib/talks';

import { Talk } from './talk';

export const dynamic = 'force-dynamic';

export default async function TalkPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ topic?: string }> }) {
  const { id } = await params;
  if (!roomOf(id)) notFound();
  const jar = await cookies();
  const isHost = isHostValue(jar.get(HOST_COOKIE)?.value);
  const listener = listenerOf(jar.get(LISTENER_COOKIE)?.value);
  return (
    <main>
      <p>
        <Link href="/">All talks</Link>
      </p>
      <Talk id={id} isHost={isHost} topic={isHost ? cleanTopic((await searchParams).topic) : ''} name={listener?.name ?? null} />
    </main>
  );
}
