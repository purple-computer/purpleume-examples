import { memo, useEffect, useRef, useState } from 'react';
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
import { describe } from './describe';
import { roleOf } from './role';
import { moderate, type Action, type Session } from './session';

// Was: the toolbar and the tile view of Jitsi Meet in the iframe, or your own
// UI on lib-jitsi-meet's TRACK_ADDED and USER_JOINED events.
export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const screens = useTracks({ sources: ['screen'] });
  const participants = useParticipants();
  const camera = useCamera(); // was: api.executeCommand('toggleVideo')
  const microphone = useMicrophone(); // was: api.executeCommand('toggleAudio')
  const screen = useScreenShare(); // was: api.executeCommand('toggleShareScreen')
  const playback = usePlaybackBlocked();
  const [note, setNote] = useState('');

  // Was: Jitsi Meet's prejoin page and startWithAudioMuted / startWithVideoMuted.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  async function act(action: Action, p: ParticipantState) {
    setNote('');
    try {
      await moderate(session, action, p.identity);
      setNote(`${action} ${p.name ?? p.identity}: done`);
    } catch (err) {
      setNote(`${action} ${p.name ?? p.identity}: ${describe(err as Error)}`);
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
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
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}${session.moderator ? ' (moderator)' : ''}`}
          </span>
        </p>
        {/* A server mute holds until the room closes or a moderator allows it again. */}
        {(microphone.mutedByServer || camera.mutedByServer) && (
          <p role="alert" id="muted-by-moderator">
            A moderator turned off your {microphone.mutedByServer ? 'microphone' : 'camera'}.
          </p>
        )}
        {note && <p className="note" id="moderation-note">{note}</p>}
        <div className="tiles">
          {screens.map((ref) => (
            <ScreenTile key={ref.track.sid} reference={ref} />
          ))}
          {participants.map((p) => (
            <CameraTile key={p.identity} participant={p} canModerate={session.moderator && !p.isLocal} onAct={act} />
          ))}
        </div>
      </section>
      <Chat />
    </div>
  );
}

// Was: the participant menu of a tile (Mute, Stop video, Kick out), which
// Jitsi showed to moderators.
const CameraTile = memo(function CameraTile({
  participant: p,
  canModerate,
  onAct,
}: {
  participant: ParticipantState;
  canModerate: boolean;
  onAct: (action: Action, p: ParticipantState) => Promise<void>;
}) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{name}</div>}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {roleOf(p.metadata) === 'moderator' && <span className="badge">moderator</span>}
        {(!p.microphone || p.microphone.muted) && <span className="note"> (mic off)</span>}
      </figcaption>
      {canModerate && (
        <p className="controls menu">
          <button onClick={() => void onAct('mute', p)}>Mute</button>
          <button onClick={() => void onAct('stop-video', p)}>Stop video</button>
          <button onClick={() => void onAct('allow', p)}>Allow</button>
          <button onClick={() => void onAct('kick', p)}>Kick out</button>
        </p>
      )}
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
