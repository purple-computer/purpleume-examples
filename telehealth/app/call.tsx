'use client';

// The visit for both sides: the two videos, mute, camera off, a chat for
// spelling things out, and a notice while the connection comes back.
import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import {
  RoomAudio,
  RoomProvider,
  useCamera,
  useMessages,
  useMicrophone,
  useParticipants,
  useRoom,
  VideoTrack,
  type ParticipantState,
} from '@purpleume/react';

import { fetchJson } from './fetch-json';

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/**
 * Joins the visit's room with a token from `tokenPath`; the SDK asks the same
 * route again when it reconnects, so the server checks the visit each time.
 */
export function Visit({ tokenPath, otherLabel, onEnded }: { tokenPath: string; otherLabel: string; onEnded: (text: string) => void }) {
  return (
    <RoomProvider
      getToken={async () => (await fetchJson<{ token: string }>(tokenPath, { method: 'POST' })).token}
      options={{ messages: true }}
      onError={(err) => onEnded(describe(err))}
      onDisconnected={(reason) => onEnded(reason === 'room_closed' ? 'The visit has ended.' : reason === 'client_initiated' ? 'You left the visit.' : `The connection ended: ${reason}.`)}
    >
      <InVisit otherLabel={otherLabel} />
      <RoomAudio />
    </RoomProvider>
  );
}

function InVisit({ otherLabel }: { otherLabel: string }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining the visit...</p>;
  return (
    <section className="call" aria-label="Visit">
      <div>
        {state === 'reconnecting' && <p className="warn" role="status">Connection lost. Reconnecting...</p>}
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
          {participants.length === 1 && <p className="muted">Waiting for the {otherLabel} to join...</p>}
        </div>
        <p className="controls">
          <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
          <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
          <button id="leave" onClick={() => void disconnect()}>
            Leave
          </button>
        </p>
        {note && <p role="status">{note}</p>}
      </div>
      <Chat />
    </section>
  );
}

/** Short text during the visit, on the topic "chat". */
function Chat() {
  const { messages, send, canSend } = useMessages('chat');
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const payload = text.trim();
    if (!payload) return;
    // Right after joining, the message channel can still be opening: retry
    // not_connected a few times, then give up with the error.
    for (let attempt = 0; ; attempt++) {
      try {
        await send(payload);
        setText('');
        setError('');
        return;
      } catch (err) {
        if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) {
          setError(describe(err as Error));
          return;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  return (
    <aside className="chat" aria-label="Chat">
      <ol id="chat-log">
        {messages.map((m) => (
          <li key={m.id}>
            <strong>{m.isLocal ? 'You' : (m.participant?.name ?? m.from?.identity ?? 'Clinic')}:</strong> {m.payload}
          </li>
        ))}
      </ol>
      <form onSubmit={submit}>
        <input id="chat-text" aria-label="Message" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Spell out a name, a dose, a link" />
        <button disabled={!canSend}>Send</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? 'You' : p.name}
        {p.microphone?.muted && ' (muted)'}
        {!p.isLocal && p.connectionQuality === 'poor' && ' (weak connection)'}
      </figcaption>
    </figure>
  );
});
