import { useEffect, useRef, useState } from 'react';
import type { LocalParticipant, RemoteParticipant, Track } from '@purpleume/rtc';

import { describe } from './describe';
import type { Session } from './session';
import { useCall } from './useCall';

export function Call({ session, onLeft }: { session: Session; onLeft: (why: string) => void }) {
  const call = useCall(session);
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
          <CameraButton participant={room.localParticipant} version={call.version} />
          {/* Was: call.hangUp() */}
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
              <code>{l.now}</code> <s title="ACS Calling SDK">{l.was}</s> {l.text}
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

// Was: a component that walked participant.videoStreams, listened to
// isAvailableChanged on each stream and created or disposed a view.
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

// Was:
//   const renderer = new VideoStreamRenderer(stream);
//   const view = await renderer.createView({ scalingMode: 'Crop' });
//   container.appendChild(view.target);   and renderer.dispose() afterwards.
// Now the page owns the <video> element, and the track is attached to it.
// Audio needs an element too: the ACS SDK played remote audio by itself.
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

// Was: call.mute() and call.unmute(). Mute keeps the track published.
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

// Was: call.startVideo(localVideoStream) and call.stopVideo(localVideoStream).
function CameraButton({ participant, version }: { participant: LocalParticipant; version: number }) {
  void version;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = Boolean(participant.getPublication('camera'));
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      if (on) await participant.unpublish('camera');
      else await participant.publishCamera({ width: 1280, height: 720 });
    } catch (err) {
      setError(describe(err as Error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button disabled={busy} onClick={() => void toggle()}>
        {on ? 'Stop video' : 'Start video'}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
