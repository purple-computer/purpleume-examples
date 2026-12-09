import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { CAPTIONER_IDENTITY } from './captions';
import { CaptionBar } from './CaptionBar';
import type { Session } from './session';
import { TranscriptPanel } from './TranscriptPanel';
import { useCaptions } from './useCaptions';

const SHOW_KEY = 'captions-shown';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  // Here, not in the caption bar: the captions keep arriving while the bar is hidden.
  const captions = useCaptions();
  const [shown, setShown] = useState(() => localStorage.getItem(SHOW_KEY) !== 'off');

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // Speaker identities to names. Someone who left keeps their identity.
  const names = useMemo(() => new Map(participants.map((p) => [p.identity, p.name ?? p.identity])), [participants]);
  const nameOf = useCallback(
    (identity: string) => (identity === session.identity ? 'You' : (names.get(identity) ?? identity)),
    [names, session.identity],
  );

  function toggle() {
    localStorage.setItem(SHOW_KEY, shown ? 'off' : 'on');
    setShown(!shown);
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          <button onClick={toggle} aria-pressed={shown}>
            {shown ? 'Hide captions' : 'Show captions'}
          </button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
        </p>
        <div className="stage">
          <div className="tiles">
            {participants
              // The captioning participant publishes nothing to look at.
              .filter((p) => p.identity !== CAPTIONER_IDENTITY)
              .map((p) => (
                <Tile key={p.identity} participant={p} />
              ))}
          </div>
          {shown && <CaptionBar captions={captions} nameOf={nameOf} />}
        </div>
      </section>
      <TranscriptPanel captions={captions} nameOf={nameOf} />
    </div>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});
