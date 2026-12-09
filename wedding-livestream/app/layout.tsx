import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import './globals.css';

// Invited guests only: keep the pages out of search engines.
export const metadata: Metadata = { title: 'Our wedding', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
