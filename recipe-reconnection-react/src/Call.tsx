import { useEffect, useRef } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { ConnectionBanner } from './ConnectionBanner';
import type { LogLine } from './connection';
import type { Session } from './session';

export function Call({ session, log, onLog }: { session: Session; log: readonly LogLine[]; onLog: (text: string) => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

  // Publish once. After a reconnect that could not resume, the SDK
  // republishes these tracks by itself: nothing to do here.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    onLog('joined');
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone, onLog]);

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span role="status" data-state={state}>
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}
          </span>
        </p>
        <ConnectionBanner onLog={onLog} />
        {/* Dimmed while reconnecting: the pictures may be frozen. */}
        <div className={state === 'reconnecting' ? 'tiles dim' : 'tiles'}>
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
        </div>
      </section>
      <aside>
        <h2>Connection log</h2>
        <ol className="log">
          {log.map((l, i) => (
            <li key={log.length - i}>
              <time>{new Date(l.at).toLocaleTimeString()}</time> {l.text}
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity} data-local={p.isLocal}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
}
