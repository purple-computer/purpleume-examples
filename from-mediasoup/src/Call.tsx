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

// Was: a store of peers, producers and consumers kept in step with protoo
// notifications (newPeer, peerClosed, newConsumer, consumerClosed,
// consumerPaused, consumerResumed), a recvTransport.consume() and a
// 'resumeConsumer' request for each new consumer, and cleanup in the right
// order on unmount. Here the room keeps that state: useParticipants and
// useTracks read it, and <VideoTrack> attaches a track to its own <video>.
export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const screens = useTracks({ sources: ['screen'] });
  const participants = useParticipants();
  const camera = useCamera(); // was: sendTransport.produce({ track, encodings, appData: { source: 'webcam' } })
  const microphone = useMicrophone(); // was: produce({ track, appData: { source: 'mic' } }), then pause()/resume()
  const screen = useScreenShare(); // was: getDisplayMedia() and produce({ appData: { source: 'screen' } })
  const playback = usePlaybackBlocked();
  const [note, setNote] = useState('');

  // Was: device.canProduce('video') and produce() once the send transport
  // existed. Viewers produce nothing.
  const started = useRef(false);
  useEffect(() => {
    if (session.viewer || state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone, session.viewer]);

  async function act(action: HostAction, p: ParticipantState) {
    setNote('');
    try {
      await hostAction(session, action, p.identity);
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
          {!session.viewer && (
            <>
              <button disabled={microphone.pending} onClick={() => void microphone.toggle().catch(() => {})}>
                {microphone.enabled ? 'Mute' : 'Unmute'}
              </button>
              <button disabled={camera.pending} onClick={() => void camera.toggle().catch(() => {})}>
                {camera.enabled ? 'Stop webcam' : 'Start webcam'}
              </button>
              <button disabled={screen.pending} onClick={() => void screen.toggle().catch(() => {})}>
                {screen.enabled ? 'Stop sharing' : 'Share screen'}
              </button>
            </>
          )}
          <button onClick={() => void disconnect()}>Leave</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span id="status" role="status">
            {state === 'reconnecting'
              ? 'Reconnecting...' // was: transport connectionstatechange and restartIce()
              : `In ${session.room} as ${session.name}${session.host ? ' (host)' : ''}${session.viewer ? ' (watching)' : ''}`}
          </span>
        </p>
        {/* A server mute holds until the room closes or the host resumes it. */}
        {(microphone.mutedByServer || camera.mutedByServer) && (
          <p role="alert" id="paused-by-host">
            The host paused your {microphone.mutedByServer ? 'microphone' : 'webcam'}.
          </p>
        )}
        {note && (
          <p className="note" id="host-note">
            {note}
          </p>
        )}
        <div className="tiles">
          {screens.map((ref) => (
            <ScreenTile key={ref.track.sid} reference={ref} />
          ))}
          {participants.map((p) => (
            <PeerTile key={p.identity} participant={p} canManage={session.host && !p.isLocal} onAct={act} />
          ))}
        </div>
      </section>
      <Chat />
    </div>
  );
}

// Was: a <video> whose srcObject was new MediaStream([consumer.track]) for the
// peer's webcam consumer, and a paused flag from consumerPaused.
const PeerTile = memo(function PeerTile({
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
          <button onClick={() => void onAct('pause-mic', p)}>Pause mic</button>
          <button onClick={() => void onAct('pause-webcam', p)}>Pause webcam</button>
          <button onClick={() => void onAct('resume', p)}>Resume</button>
          <button onClick={() => void onAct('close-peer', p)}>Close peer</button>
        </p>
      )}
    </figure>
  );
});

// Was: the consumer of a producer with appData.source 'screen'. Here a
// screen share is one more track of the same participant.
const ScreenTile = memo(function ScreenTile({ reference }: { reference: TrackReference }) {
  const name = reference.participant.name ?? reference.participant.identity;
  return (
    <figure className="tile screen" data-local={reference.participant.isLocal || undefined}>
      <VideoTrack track={reference.track} />
      <figcaption>{reference.participant.isLocal ? 'Your screen' : `${name}'s screen`}</figcaption>
    </figure>
  );
});
