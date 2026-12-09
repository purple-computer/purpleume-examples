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
import { hostAction, type HostAction, type Session } from './session';

// Was: one <canvas> (or <video-player-container>) for everybody, with
// stream.renderVideo(canvas, userId, width, height, x, y, quality) or
// stream.attachVideo(userId, quality) for each user whose
// peer-video-state-change said "Start", and your own layout arithmetic.
// Here each person is a component: <VideoTrack> attaches the track to its own
// <video>, and CSS grid does the layout.
export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const screens = useTracks({ sources: ['screen'] }); // was: active-share-change
  const participants = useParticipants(); // was: client.getAllUser(), user-added, user-removed
  const camera = useCamera(); // was: stream.startVideo() and stopVideo()
  const microphone = useMicrophone(); // was: stream.startAudio(), muteAudio(), unmuteAudio()
  const screen = useScreenShare(); // was: stream.startShareScreen(element) and stopShareScreen()
  const playback = usePlaybackBlocked();
  const [note, setNote] = useState('');

  // Was: stream.startVideo() and stream.startAudio() after join.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  async function act(action: HostAction, p?: ParticipantState) {
    setNote('');
    const who = p ? ` ${p.name ?? p.identity}` : '';
    try {
      await hostAction(session, action, p?.identity);
      setNote(`${action}${who}: done`);
    } catch (err) {
      setNote(`${action}${who}: ${describe(err as Error)}`);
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
            {camera.enabled ? 'Stop video' : 'Start video'}
          </button>
          <button disabled={screen.pending} onClick={() => void screen.toggle().catch(() => {})}>
            {screen.enabled ? 'Stop sharing' : 'Share screen'}
          </button>
          <button onClick={() => void disconnect()}>Leave</button>
          {session.host && (
            <button id="end-session" onClick={() => void act('end')}>
              End session for all
            </button>
          )}
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span id="status" role="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.topic} as ${session.name}${session.host ? ' (host)' : ''}`}
          </span>
        </p>
        {/* A server mute holds until the room closes or the host allows it again. */}
        {microphone.mutedByServer && (
          <p role="alert" id="muted-by-host">
            The host muted your microphone.
          </p>
        )}
        {note && (
          <p className="note" id="host-note">
            {note}
          </p>
        )}
        <div className="tiles">
          {screens.map((ref) => (
            <ShareTile key={ref.track.sid} reference={ref} />
          ))}
          {participants.map((p) => (
            <UserTile key={p.identity} participant={p} canManage={session.host && !p.isLocal} onAct={act} />
          ))}
        </div>
      </section>
      <Chat />
    </div>
  );
}

// Was: one rectangle of the shared canvas, with the user's displayName from
// client.getUser(userId) and its muted and bVideoOn flags.
const UserTile = memo(function UserTile({
  participant: p,
  canManage,
  onAct,
}: {
  participant: ParticipantState;
  canManage: boolean;
  onAct: (action: HostAction, p: ParticipantState) => Promise<void>;
}) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{name}</div>}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {roleOf(p.metadata) === 'host' && <span className="badge">host</span>}
        {(!p.microphone || p.microphone.muted) && <span className="note"> (mic off)</span>}
      </figcaption>
      {canManage && (
        <p className="controls menu">
          <button onClick={() => void onAct('mute', p)}>Mute</button>
          <button onClick={() => void onAct('allow', p)}>Allow to unmute</button>
          <button onClick={() => void onAct('remove', p)}>Remove</button>
        </p>
      )}
    </figure>
  );
});

// Was: stream.startShareView(canvas, userId) after active-share-change. Here a
// share is one more track of the same participant.
const ShareTile = memo(function ShareTile({ reference }: { reference: TrackReference }) {
  const name = reference.participant.name ?? reference.participant.identity;
  return (
    <figure className="tile screen" data-local={reference.participant.isLocal || undefined}>
      <VideoTrack track={reference.track} />
      <figcaption>{reference.participant.isLocal ? 'Your screen' : `${name}'s screen`}</figcaption>
    </figure>
  );
});
