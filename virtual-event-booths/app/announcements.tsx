'use client';

import type { Announcement } from '@/lib/program';

/** Announcements from the server, newest first. */
export function Announcements({ list }: { list: Announcement[] }) {
  if (list.length === 0) return null;
  return (
    <ul className="announcements" id="announcements" aria-live="polite">
      {list.map((a) => (
        <li key={a.at}>{a.text}</li>
      ))}
    </ul>
  );
}
