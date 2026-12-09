import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { byRecentSpeech, mainSpeaker } from './speaking';
import { SpeakersProvider, useSpeakers, useTalkingWhileMuted } from './SpeakersProvider';
import type { Session } from './session';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  return (
    <SpeakersProvider>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <button onClick={() => void microphone.toggle().catch(() => {})} disabled={!microphone.track}>
          {microphone.muted ? 'Unmute' : 'Mute'}
        </button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
      </p>
      <Stage />
    </SpeakersProvider>
  );
}

/** The main tile, the grid with rings, and the people list by most recent speech. */
function Stage() {
  const participants = useParticipants();
  const speakers = useSpeakers();
  const mutedTalk = useTalkingWhileMuted();
  const present = useMemo(() => new Set(participants.map((p) => p.identity)), [participants]);

  // The main speaker is held for a moment after they stop, so two people
  // talking in turn do not make the layout jump. A tick re-checks the hold.
  const [main, setMain] = useState<string>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setMain((current) => mainSpeaker(current, speakers, present, Date.now()));
  }, [speakers, present, tick]);

  const mainP = participants.find((p) => p.identity === main);
  const ordered = byRecentSpeech(participants, speakers);
  return (
    <div className="call">
      <section>
        <p className="speaking-line" aria-live="polite">
          {mainP ? `Speaking: ${mainP.isLocal ? 'you' : (mainP.name ?? mainP.identity)}` : 'Nobody has spoken yet'}
        </p>
        {mutedTalk && <p className="hint">You are muted. Unmute to be heard.</p>}
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} speaking={speakers.now.has(p.identity)} main={p.identity === main} />
          ))}
        </div>
      </section>
      <aside>
        <h2>People</h2>
        <ol className="people">
          {ordered.map((p) => (
            <li key={p.identity} className={speakers.now.has(p.identity) ? 'speaking' : undefined}>
              {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
              {p.microphone?.muted && <span className="badge">muted</span>}
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

const Tile = memo(function Tile({ participant: p, speaking, main }: { participant: ParticipantState; speaking: boolean; main: boolean }) {
  return (
    <figure className={`tile${speaking ? ' speaking' : ''}${main ? ' main' : ''}`} data-identity={p.identity} data-local={p.isLocal} data-speaking={speaking}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});
