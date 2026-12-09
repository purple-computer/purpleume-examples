import { memo, useEffect, useRef, useState } from 'react';
import {
  type ParticipantState,
  useCamera,
  useMicrophone,
  useParticipants,
  usePlaybackBlocked,
  useRoom,
  useScreenShare,
  useTracks,
  VideoTrack,
} from '@purpleume/react';

import { describe } from './describe';
import { eject, inviteLink, type Session } from './session';
import { useAppMessage } from './useAppMessage';

interface Hand {
  raised: boolean;
}

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom(); // was: useMeetingState() and callObject.leave()
  const participants = useParticipants(); // was: useParticipantIds() and useParticipant(id)
  const screens = useTracks({ sources: ['screen'] }); // was: useScreenShare().screens
  const camera = useCamera(); // was: useLocalSessionId() + useVideoTrack + callObject.setLocalVideo
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const playback = usePlaybackBlocked();
  const [hands, setHands] = useState<ReadonlySet<string>>(new Set());
  const [myHand, setMyHand] = useState(false);
  const [error, setError] = useState('');

  // Was: useAppMessage({ onAppMessage: (ev) => ... ev.fromId ... }), the same call.
  const sendAppMessage = useAppMessage<Hand>({
    onAppMessage: ({ data, fromId }) => {
      if (!fromId || typeof data?.raised !== 'boolean') return;
      setHands((h) => {
        const next = new Set(h);
        if (data.raised) next.add(fromId);
        else next.delete(fromId);
        return next;
      });
    },
  });

  // Was: start_video_off and start_audio_off in the meeting token.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    if (session.join.video) camera.start().catch(() => {});
    if (session.join.audio) microphone.start().catch(() => {});
  }, [state, camera, microphone, session.join]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  async function toggleHand() {
    const raised = !myHand;
    try {
      await sendAppMessage({ raised }, '*');
      setMyHand(raised);
    } catch (e) {
      setError(`Not sent: ${describe(e as Error)}`);
    }
  }

  return (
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
        <button id="hand" onClick={() => void toggleHand()}>
          {myHand ? 'Lower hand' : 'Raise hand'}
        </button>
        <button onClick={() => void disconnect()}>Leave</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span id="status" role="status">
          {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}${session.owner ? ' (owner)' : ''}`}
        </span>
      </p>
      <p className="note">
        Invite: <code id="invite">{inviteLink(session.room)}</code>
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="tiles">
        {screens.map((ref) => (
          <figure key={ref.track.sid} className="tile screen" data-local={ref.participant.isLocal || undefined}>
            <VideoTrack track={ref.track} />
            <figcaption>{ref.participant.name ?? ref.participant.identity}'s screen</figcaption>
          </figure>
        ))}
        {participants.map((p) => (
          <Tile
            key={p.identity}
            participant={p}
            hand={p.isLocal ? myHand : hands.has(p.identity)}
            onEject={
              session.owner && !p.isLocal
                ? () =>
                    eject(session, p.identity).catch((e: Error) => {
                      setError(e.message);
                    })
                : undefined
            }
          />
        ))}
      </div>
    </section>
  );
}

// Was: a tile with <DailyVideo sessionId={id} type="video" /> and the
// participant's user_name.
const Tile = memo(function Tile({ participant: p, hand, onEject }: { participant: ParticipantState; hand: boolean; onEject?: () => void }) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{name}</div>}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {hand && <span className="badge hand">hand raised</span>}
        {(!p.microphone || p.microphone.muted) && <span className="note"> (mic off)</span>}
        {onEject && (
          <button className="eject" onClick={onEject}>
            Eject
          </button>
        )}
      </figcaption>
    </figure>
  );
});
