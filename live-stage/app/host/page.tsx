import type { Metadata } from 'next';

import { Console } from './console';

export const metadata: Metadata = { title: 'Live stage: host', robots: { index: false } };

export default function HostPage() {
  return (
    <main>
      <h1>Live stage: host</h1>
      <Console />
    </main>
  );
}
