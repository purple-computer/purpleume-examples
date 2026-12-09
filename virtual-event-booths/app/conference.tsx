'use client';

import { useState } from 'react';

import type { Announcement, Booth as BoothInfo, Role } from '@/lib/program';
import { Announcements } from './announcements';
import { Booth } from './booth';
import { Hall } from './hall';
import { Stage } from './stage';

type Place = { kind: 'stage' } | { kind: 'hall' } | { kind: 'booth'; booth: BoothInfo };

/**
 * The event after the badge desk. Only the stage and a booth are rooms; the
 * hall is a list. Leaving one for another unmounts it, which leaves its room.
 */
export function Conference({ role, name }: { role: Role; name: string }) {
  const [place, setPlace] = useState<Place>({ kind: 'stage' });
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const onAnnouncement = (a: Announcement) => setAnnouncements((l) => (l.some((x) => x.at === a.at) ? l : [a, ...l].slice(0, 5)));

  return (
    <main>
      <nav className="controls">
        <b>DevConf Online</b>
        <span className="note">
          {name} · {role}
        </span>
        <button id="go-stage" disabled={place.kind === 'stage'} onClick={() => setPlace({ kind: 'stage' })}>
          Main stage
        </button>
        <button id="go-hall" disabled={place.kind === 'hall'} onClick={() => setPlace({ kind: 'hall' })}>
          Expo hall
        </button>
      </nav>
      <Announcements list={announcements} />
      {place.kind === 'stage' && <Stage role={role} onAnnouncement={onAnnouncement} />}
      {place.kind === 'hall' && <Hall role={role} onEnter={(booth) => setPlace({ kind: 'booth', booth })} />}
      {place.kind === 'booth' && <Booth key={place.booth.id} booth={place.booth} onAnnouncement={onAnnouncement} />}
    </main>
  );
}
