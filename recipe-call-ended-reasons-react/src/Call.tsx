import { memo, useEffect, useRef, useState } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, VideoTrack } from '@purpleume/react';

import { endNote, leftNotice } from './reasons';
import { post, type Session } from './session';

interface Toast {
  id: number;
  text: string;
}

export function Call({ session, onNote }: { session: Session; onNote: (text: string) => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [sentence, setSentence] = useState('');
  const [hostError, setHostError] = useState('');

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // Your server's sentence, sent just before it removes this person or closes
  // the room. App keeps it for the end screen.
  useRoomEvent('message', (m) => {
    const text = endNote(m);
    if (text) onNote(text);
  });

  // A short notice when someone else leaves, with the reason.
  const nextId = useRef(0);
  useRoomEvent('participantLeft', ({ participant, reason }) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, text: leftNotice(participant.name ?? participant.identity, reason) }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  });

  async function host(path: '/api/remove' | '/api/close', extra: object = {}) {
    setHostError('');
    try {
      await post(path, { room: session.room, seat: session.seat, ...extra });
    } catch (err) {
      setHostError((err as Error).message);
    }
  }

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  return (
    <section className="call">
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        {session.host && <button onClick={() => void host('/api/close')}>End for everyone</button>}
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">{`In ${session.room} as ${session.name}${session.host ? ' (host)' : ''}`}</span>
      </p>
      {session.host && (
        <p className="controls">
          <label>
            Sentence for the person you remove{' '}
            <input value={sentence} maxLength={300} placeholder="A host removed you from the call." onChange={(e) => setSentence(e.target.value)} />
          </label>
          {hostError && <span role="alert">{hostError}</span>}
        </p>
      )}
      <div className="stage">
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} onRemove={session.host && !p.isLocal ? () => void host('/api/remove', { identity: p.identity, note: sentence }) : undefined} />
          ))}
        </div>
        {/* Retries are not an ending: the tiles stay mounted under the overlay. */}
        {state === 'reconnecting' && (
          <div className="overlay" role="status">
            Reconnecting...
          </div>
        )}
      </div>
      <ul className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <li key={t.id}>{t.text}</li>
        ))}
      </ul>
    </section>
  );
}

const Tile = memo(function Tile({ participant: p, onRemove }: { participant: ParticipantState; onRemove?: () => void }) {
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {onRemove && <button onClick={onRemove}>Remove</button>}
      </figcaption>
    </figure>
  );
});
