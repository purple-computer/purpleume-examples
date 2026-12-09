import { memo, useEffect, useRef, useState } from 'react';
import {
  type ParticipantState,
  useCamera,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  VideoTrack,
} from '@purpleume/react';

import { Chat } from './Chat';
import { describe } from './describe';
import { roleOf, setMicMuted, type Session } from './session';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  // Was: streamCreated -> session.subscribe(event.stream, 'subscribers', ...)
  // for every stream, which put Vonage's own video element into a div.
  // Tracks arrive subscribed; React draws a <video> per participant.
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [error, setError] = useState('');
  // Who this moderator muted. Only the muted participant's own SDK reports a
  // server mute (mutedByServer); the others see a muted microphone.
  const [silenced, setSilenced] = useState<ReadonlySet<string>>(new Set());
  const publishes = session.role !== 'subscriber';
  const moderator = session.role === 'moderator';

  // Was: OT.initPublisher('publisher', { insertMode: 'append' }) and session.publish(publisher).
  const started = useRef(false);
  useEffect(() => {
    if (!publishes || state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((e: Error) => setError(describe(e)));
    microphone.start().catch((e: Error) => setError(describe(e)));
  }, [publishes, state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          {publishes && (
            <>
              {/* Was: publisher.publishAudio(false / true). After a server mute only the server can unmute. */}
              <button id="mic" disabled={microphone.pending || microphone.mutedByServer} onClick={() => void microphone.toggle().catch(() => {})}>
                {microphone.mutedByServer ? 'Muted by the moderator' : microphone.enabled ? 'Mute' : 'Unmute'}
              </button>
              <button disabled={camera.pending} onClick={() => void camera.toggle().catch(() => {})}>
                {camera.enabled ? 'Stop camera' : 'Start camera'}
              </button>
            </>
          )}
          <button onClick={() => void disconnect()}>Leave</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span id="status" role="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `Appointment ${session.appointment} (room ${session.room}) as ${session.name}, ${session.role}`}
          </span>
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="tiles">
          {participants.map((p) => (
            <Tile
              key={p.identity}
              participant={p}
              silenced={silenced.has(p.identity)}
              onMute={
                moderator && !p.isLocal && roleOf(p.metadata) !== 'subscriber'
                  ? (muted) =>
                      setMicMuted(session, p.identity, muted).then(
                        () =>
                          setSilenced((prev) => {
                            const next = new Set(prev);
                            if (muted) next.add(p.identity);
                            else next.delete(p.identity);
                            return next;
                          }),
                        (e: Error) => setError(e.message),
                      )
                  : undefined
              }
            />
          ))}
        </div>
      </section>
      <Chat />
    </div>
  );
}

const Tile = memo(function Tile({ participant: p, silenced, onMute }: { participant: ParticipantState; silenced: boolean; onMute?: (muted: boolean) => void }) {
  const name = p.name ?? p.identity;
  const role = roleOf(p.metadata);
  const mic = p.microphone;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{name}</div>}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {role && <span className="badge">{role}</span>}
        {mic?.mutedByServer || silenced ? (
          <span className="note server-muted"> (muted by the moderator)</span>
        ) : (
          (!mic || mic.muted) && role !== 'subscriber' && <span className="note"> (mic off)</span>
        )}
        {onMute && (
          <button className="mute" onClick={() => onMute(!silenced)}>
            {silenced ? 'Allow to speak' : 'Mute'}
          </button>
        )}
      </figcaption>
    </figure>
  );
});
