'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, Track } from '@purpleume/rtc';

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

export function Call() {
  const [room, setRoom] = useState<Room | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    // In development, React's Strict Mode runs this effect, its cleanup, and
    // the effect again. With this flag the first run stops before it connects,
    // so that you do not join twice.
    let left = false;
    let current: Room | undefined;

    // purpleume:excerpt start
    async function join() {
      try {
        const token = await getToken();
        if (left) return;
        // With getToken, the SDK can fetch a new token when it has to reconnect.
        current = await Room.connect(token, { getToken });
        if (left) {
          // The user left while the room was connecting. disconnect() tells
          // the server, so the others do not see a participant who is gone.
          await current.disconnect();
          return;
        }
        for (const event of REFRESH_ON) current.on(event, refresh);
        current.on('disconnected', ({ reason, error }) => {
          if (left) return;
          setRoom(null);
          const message =
            error?.reason === 'spending_limit'
              ? 'The room was closed: the account reached its monthly spending limit'
              : `Left the room: ${reason}`;
          setEnded((previous) => previous ?? message);
        });
        setRoom(current);

        await current.localParticipant.publishCamera();
        await current.localParticipant.publishMicrophone();
      } catch (err) {
        if (left) return;
        const message = err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
        // When the room ended while publishing, keep the reason shown above.
        setEnded((previous) => previous ?? message);
        await current?.disconnect();
      }
    }
    // purpleume:excerpt end
    void join();

    // Leaving the page leaves the room and turns the camera off.
    return () => {
      left = true;
      void current?.disconnect();
    };
  }, []);

  if (ended) {
    return (
      <>
        <p role="status">{ended}</p>
        <Link href="/">Back</Link>
      </>
    );
  }
  if (!room) return <p role="status">Connecting...</p>;

  return (
    <>
      <p role="status">{room.state === 'reconnecting' ? 'Reconnecting...' : 'Connected'}</p>
      <p className="controls">
        <MuteButton participant={room.localParticipant} source="microphone" />
        <MuteButton participant={room.localParticipant} source="camera" />
        {/* Some browsers do not play sound until the user clicks something. */}
        {room.playbackBlockedElements.length > 0 && (
          <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
        )}
        <Link href="/">Leave</Link>
      </p>
      <div className="tiles">
        <Tile participant={room.localParticipant} />
        {[...room.remoteParticipants.values()].map((participant) => (
          <Tile key={participant.identity} participant={participant} />
        ))}
      </div>
    </>
  );
}

function MuteButton({ participant, source }: { participant: LocalParticipant; source: 'camera' | 'microphone' }) {
  const publication = participant.getPublication(source);
  if (!publication) return null;
  // Only the server can lift its own mute (for example a host muting you
  // through the REST API): setMuted(false) fails with `forbidden` meanwhile.
  if (publication.mutedByServer) return <span>{source} muted by the server</span>;
  return (
    // setMuted fires trackMuted, which refreshes the page. It can fail while
    // the room is reconnecting, or with `forbidden` if the server muted the
    // track just now; the page then shows the track as it really is.
    <button onClick={() => participant.setMuted(source, !publication.muted).catch(console.warn)}>
      {publication.muted ? 'Unmute' : 'Mute'} {source}
    </button>
  );
}

function Tile({ participant }: { participant: LocalParticipant | RemoteParticipant }) {
  const camera = participant.getPublication('camera');
  const microphone = participant.getPublication('microphone');
  return (
    <figure>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {!participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {participant.name ?? participant.identity}
        {participant.isLocal && ' (you)'}
        {microphone?.muted && ' - muted'}
        {/* The SDK blurs or blacks out the video by itself. This is the label. */}
        {camera?.moderation === 'flagged' && ' - flagged by moderation'}
        {/* The account's moderation is paused: the video plays without being checked. */}
        {camera?.moderation === 'paused' && ' - not checked by moderation (paused)'}
      </figcaption>
    </figure>
  );
}

function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  return track.kind === 'video' ? <video ref={ref} playsInline /> : <audio ref={ref} />;
}
