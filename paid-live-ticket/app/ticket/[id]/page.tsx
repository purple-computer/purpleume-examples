import type { Metadata } from 'next';

import { Ticket } from './ticket';

export const metadata: Metadata = { title: 'Your ticket', robots: { index: false }, referrer: 'no-referrer' };

export default async function TicketPage({ params }: PageProps<'/ticket/[id]'>) {
  const { id } = await params;
  return (
    <main>
      <Ticket id={id} />
    </main>
  );
}
