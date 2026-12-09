import { useEffect, useRef, useState } from 'react';
import type { LocalParticipant, RemoteParticipant, Track } from '@purpleume/rtc';

import { describe } from './describe';
import type { Session } from './session';
import { useVideoRoom } from './useVideoRoom';

export function Call({ session, onLeft }: { session: Session; onLeft: (why: string) => void }) {
  const call = useVideoRoom(session);
  const { room, state } = call;

  useEffect(() => {
    if (state !== 'disconnected') return;
    onLeft(call.error ? describe(call.error) : `Left the room: ${call.disconnectReason ?? 'left'}`);
  }, [state, call.error, call.disconnectReason, onLeft]);

  if (!room) return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          <MicButton participant={room.localParticipant} version={call.version} />
          <button onClick={call.leave}>Leave</button>
          {call.playbackBlocked && <button onClick={() => void room.resumePlayback()}>Play sound</button>}
          <span id="status" role="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${room.name} as ${session.name}`}
          </span>
        </p>
        {call.error && <p role="alert">{describe(call.error)}</p>}
        <div className="tiles">
          <ParticipantTile participant={room.localParticipant} version={call.version} />
          {call.participants.map((p) => (
            // Key by identity: after a reconnect that could not resume, the sid changes.
            <ParticipantTile key={p.identity} participant={p} version={call.version} />
          ))}
        </div>
      </section>
      <aside className="chat">
        <h2>Events</h2>
        <ol className="log" aria-label="Events">
          {call.log.map((l) => (
            <li key={l.id}>
              <code>{l.now}</code> <s title="twilio-video">{l.was}</s> {l.text}
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

// Was: a Participant component that walked participant.tracks (the track
// publications), kept the subscribed tracks in state and listened to
// trackSubscribed and trackUnsubscribed on the participant.
function ParticipantTile({ participant: p, version }: { participant: LocalParticipant | RemoteParticipant; version: number }) {
  void version; // re-read the publications when a track changes
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {camera?.track && !camera.muted ? <TrackElement track={camera.track} /> : <div className="off">{name}</div>}
      {/* Your own microphone is not played back. */}
      {!p.isLocal && microphone?.track && <TrackElement track={microphone.track} />}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {(!microphone || microphone.muted) && <span className="note"> (mic off)</span>}
      </figcaption>
    </figure>
  );
}

// Was: track.attach(element) in an effect and track.detach(element) in its
// cleanup, on a twilio-video track. Same calls, same place.
function TrackElement({ track }: { track: Track }) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = track.kind === 'video' ? video.current : audio.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return track.kind === 'video' ? <video ref={video} /> : <audio ref={audio} />;
}

// Was: localAudioTrack.disable() and enable(). Mute keeps the track published.
function MicButton({ participant, version }: { participant: LocalParticipant; version: number }) {
  void version;
  const [busy, setBusy] = useState(false);
  const mic = participant.getPublication('microphone');
  if (!mic) return null;
  return (
    <button
      disabled={busy}
      onClick={() => {
        setBusy(true);
        participant.setMuted('microphone', !mic.muted).finally(() => setBusy(false));
      }}
    >
      {mic.muted ? 'Unmute' : 'Mute'}
    </button>
  );
}
