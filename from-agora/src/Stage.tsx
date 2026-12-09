import { memo, useEffect, useRef, useState } from 'react';
import {
  type TrackReference,
  useCamera,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useTracks,
  VideoTrack,
} from '@purpleume/react';

import { describe } from './describe';
import { roleOf } from './roles';
import type { Role, Session } from './session';

export function Stage({ session, onSwitchRole }: { session: Session; onSwitchRole: (role: Role, passcode?: string) => Promise<void> }) {
  const { state, disconnect, room } = useRoom();
  // Was: client.on('user-published', async (user, mediaType) => { await client.subscribe(user, mediaType); user.videoTrack.play(el) }).
  // Tracks arrive subscribed; useTracks lists the cameras on stage.
  const cameras = useTracks({ sources: ['camera'] });
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const isHost = session.role === 'host';

  // Was: AgoraRTC.createMicrophoneAndCameraTracks() and client.publish([...]) after join.
  const started = useRef(false);
  useEffect(() => {
    if (!isHost || state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((e: Error) => setError(describe(e)));
    microphone.start().catch((e: Error) => setError(describe(e)));
  }, [isHost, state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  const hosts = participants.filter((p) => roleOf(p.metadata) === 'host');
  const watching = participants.length - hosts.length;

  async function switchTo(role: Role) {
    setError('');
    try {
      await onSwitchRole(role, role === 'host' ? passcode : undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section>
      <p className="controls">
        {isHost ? (
          <>
            <button disabled={microphone.pending} onClick={() => void microphone.toggle().catch(() => {})}>
              {microphone.enabled ? 'Mute' : 'Unmute'}
            </button>
            <button disabled={camera.pending} onClick={() => void camera.toggle().catch(() => {})}>
              {camera.enabled ? 'Stop camera' : 'Start camera'}
            </button>
            <button onClick={() => void switchTo('audience')}>Back to the audience</button>
          </>
        ) : (
          <>
            <input aria-label="Host passcode" id="host-passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} placeholder="Host passcode" />
            <button id="become-host" onClick={() => void switchTo('host')}>
              Become a host
            </button>
          </>
        )}
        <button onClick={() => void disconnect()}>Leave</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span id="status" role="status">
          {state === 'reconnecting'
            ? 'Reconnecting...'
            : `${session.channel} (room ${room?.name}) as ${session.identity}, ${isHost ? 'host' : 'audience'}; ${hosts.length} on stage, ${watching} watching`}
        </span>
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="tiles">
        {cameras.map((ref) => (
          <HostTile key={ref.participant.identity} reference={ref} />
        ))}
        {cameras.length === 0 && <p className="note">Nobody is on stage yet.</p>}
      </div>
    </section>
  );
}

const HostTile = memo(function HostTile({ reference: { participant: p, track } }: { reference: TrackReference }) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {track.muted ? <div className="off">{name}</div> : <VideoTrack track={track} mirror={p.isLocal} />}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name} <span className="badge">{p.identity}</span>
        {(!p.microphone || p.microphone.muted) && <span className="note"> (mic off)</span>}
      </figcaption>
    </figure>
  );
});
