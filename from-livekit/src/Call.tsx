import { memo, useEffect, useRef } from 'react';
import {
  type ParticipantState,
  type TrackReference,
  useCamera,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useScreenShare,
  useTracks,
  VideoTrack,
} from '@purpleume/react';

import { Chat } from './Chat';
import type { Session } from './session';

// Was: useTracks([{ source: Track.Source.Camera, withPlaceholder: true },
// Track.Source.ScreenShare]) feeding a <GridLayout> of <ParticipantTile>s.
// Here the screen shares come from useTracks, and the cameras from
// useParticipants so that someone without a camera still gets a tile.
export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom(); // was: useConnectionState() and room.disconnect()
  const screens = useTracks({ sources: ['screen'] });
  const participants = useParticipants();
  const camera = useCamera(); // was: useLocalParticipant().isCameraEnabled + setCameraEnabled
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const playback = usePlaybackBlocked(); // was: <StartAudio />

  // Was: the video and audio props of <LiveKitRoom>: publish once joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        {/* Was: <ControlBar /> */}
        <p className="controls">
          <button disabled={microphone.pending} onClick={() => void microphone.toggle().catch(() => {})}>
            {microphone.enabled ? 'Mute' : 'Unmute'}
          </button>
          <button disabled={camera.pending} onClick={() => void camera.toggle().catch(() => {})}>
            {camera.enabled ? 'Stop camera' : 'Start camera'}
          </button>
          <button disabled={screen.pending} onClick={() => void screen.toggle().catch(() => {})}>
            {screen.enabled ? 'Stop sharing' : 'Share screen'}
          </button>
          <button onClick={() => void disconnect()}>Leave</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span id="status" role="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}
          </span>
        </p>
        <div className="tiles">
          {screens.map((ref) => (
            <ScreenTile key={ref.track.sid} reference={ref} />
          ))}
          {participants.map((p) => (
            <CameraTile key={p.identity} participant={p} />
          ))}
        </div>
      </section>
      <Chat />
    </div>
  );
}

// Was: <ParticipantTile> with <VideoTrack trackRef={...}> and <ParticipantName>.
const CameraTile = memo(function CameraTile({ participant: p }: { participant: ParticipantState }) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{name}</div>}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {(!p.microphone || p.microphone.muted) && <span className="note"> (mic off)</span>}
      </figcaption>
    </figure>
  );
});

const ScreenTile = memo(function ScreenTile({ reference }: { reference: TrackReference }) {
  const name = reference.participant.name ?? reference.participant.identity;
  return (
    <figure className="tile screen" data-local={reference.participant.isLocal || undefined}>
      <VideoTrack track={reference.track} />
      <figcaption>{reference.participant.isLocal ? 'Your screen' : `${name}'s screen`}</figcaption>
    </figure>
  );
});
