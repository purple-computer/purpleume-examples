import { notFound } from 'next/navigation';

import { ID_RE } from '@/lib/lessons';

import { HandsCamera } from './hands-camera';

// The page the teacher's phone opens from the QR code.
export default async function HandsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_RE.test(id)) notFound();
  return (
    <main className="phone">
      <h1>Hands camera</h1>
      <HandsCamera id={id} />
    </main>
  );
}
