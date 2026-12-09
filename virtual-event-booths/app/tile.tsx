'use client';

import type { LocalParticipant, RemoteParticipant } from '@purpleume/rtc';

import { roleOf } from '@/lib/program';
import { Media } from './media';

/** One person's camera and sound, with their name and role. */
export function Tile({ participant: p }: { participant: LocalParticipant | RemoteParticipant }) {
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  const role = roleOf(p.identity);
  return (
    <figure className="tile" data-identity={p.identity}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {!p.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {p.isLocal ? `${p.name} (you)` : p.name}
        {role !== 'attendee' && <span className="badge">{role}</span>}
      </figcaption>
    </figure>
  );
}
