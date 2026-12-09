// The call. Imported with next/dynamic and ssr: false from pages/room/[id].tsx,
// so this file and @purpleume/rtc only ever run in the browser.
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

export function Call({ room: roomName }: { room: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    // In development, React's Strict Mode runs this effect, its cleanup, and
    // the effect again. With this flag the first run stops before it connects.
    let left = false;
    let current: Room | undefined;

    // The API route decides the identity from the session cookie; the page
    // sends only the room. The SDK calls this again when it reconnects.
    async function getToken(): Promise<string> {
      const res = await fetch('/api/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ room: roomName }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `token: HTTP ${res.status}`);
      return body.token;
    }

    async function join() {
      try {
        const token = await getToken();
        if (left) return;
        current = await Room.connect(token, { getToken });
        if (left) {
          // Left while connecting: disconnect() tells the server at once.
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
        setEnded((previous) => previous ?? message);
        await current?.disconnect();
      }
    }
    void join();

    // next/link navigation keeps the app alive: this cleanup is what leaves
    // the room and turns the camera off when someone clicks away.
    return () => {
      left = true;
      void current?.disconnect();
    };
  }, [roomName]);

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
        <Link href="/" id="leave">
          Leave
        </Link>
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
  // Only the server can lift its own mute: setMuted(false) fails meanwhile.
  if (publication.mutedByServer) return <span>{source} muted by the server</span>;
  return (
    <button onClick={() => participant.setMuted(source, !publication.muted).catch(console.warn)}>
      {publication.muted ? 'Unmute' : 'Mute'} {source}
    </button>
  );
}

function Tile({ participant }: { participant: LocalParticipant | RemoteParticipant }) {
  const camera = participant.getPublication('camera');
  const microphone = participant.getPublication('microphone');
  return (
    <figure data-identity={participant.identity} data-local={participant.isLocal ? '' : undefined}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {!participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {participant.name ?? participant.identity}
        {participant.isLocal && ' (you)'}
        {microphone?.muted && ' - muted'}
        {camera?.moderation === 'flagged' && ' - flagged by moderation'}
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
  return track.kind === 'video' ? <video ref={ref} playsInline muted /> : <audio ref={ref} />;
}
