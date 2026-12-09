import type { Metadata } from 'next';

import { Console } from './console';

export const metadata: Metadata = { title: 'Live show: performer', robots: { index: false } };

export default function HostPage() {
  return (
    <main>
      <h1>Live show: performer</h1>
      <Console />
    </main>
  );
}
