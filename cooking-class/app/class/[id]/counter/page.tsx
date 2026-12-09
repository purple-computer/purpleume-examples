import { notFound } from 'next/navigation';

import { ID_RE } from '@/lib/classes';

import { CounterCamera } from './counter-camera';

// The page the counter device opens from the QR code.
export default async function CounterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_RE.test(id)) notFound();
  return (
    <main>
      <h1>Counter camera</h1>
      <CounterCamera id={id} />
    </main>
  );
}
