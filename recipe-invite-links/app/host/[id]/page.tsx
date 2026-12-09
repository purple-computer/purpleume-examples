import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { currentHost } from '@/lib/current-host';
import { byId } from '@/lib/invites';
import { kv } from '@/lib/kv';

import { HostCall } from './host-call';

export const dynamic = 'force-dynamic';

export default async function HostPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await currentHost())) redirect('/');
  const invite = await byId(kv(), (await params).id);
  if (!invite) notFound();
  return (
    <main>
      <p>
        <Link href="/">All links</Link>
      </p>
      <h1>{invite.title}</h1>
      <HostCall id={invite.id} />
    </main>
  );
}
