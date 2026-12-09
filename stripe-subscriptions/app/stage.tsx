'use client';

// What both pages show: the host's screen share and camera large, and the
// members on the speaker plan who turned their camera on.
import { memo } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { useParticipants, VideoTrack, type ParticipantState } from '@purpleume/react';

export const HOST_IDENTITY = 'host';

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

export function Stage() {
  const participants = useParticipants();
  const host = participants.find((p) => p.identity === HOST_IDENTITY);
  const speakers = participants.filter((p) => p.identity !== HOST_IDENTITY && (p.camera || p.microphone));
  return (
    <section aria-label="Live room">
      {!host && <p className="notice">The host is not live yet. This page joins by itself when they are.</p>}
      {host?.screen && (
        <figure className="screen" data-source="screen">
          <VideoTrack track={host.screen} />
        </figure>
      )}
      <div className="tiles">
        {host && <Tile participant={host} />}
        {speakers.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
      <p className="muted">{participants.length} in the room</p>
    </section>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? 'You' : p.name}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});
