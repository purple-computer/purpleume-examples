import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import type { Session } from './session';
import { useWire, type ChatLine } from './useWire';
import { TEXT_MAX } from './wire';

// Was: a useEffect that opened a peer connection to every other peer id, kept
// a map of MediaStreams, and restarted ICE when one failed. Here the provider
// holds one connection; useParticipants lists everyone with their tracks.
export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const wire = useWire(session.identity);

  // Publish once, when the room is joined: one upload, whatever the number of people.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  const names = useMemo(() => new Map(participants.map((p) => [p.identity, p.name ?? p.identity])), [participants]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <div className="call">
      <section>
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
        </p>
        <div className="tiles">
          {participants.map((p) => (
            <Tile
              key={p.identity}
              participant={p}
              waved={wire.lastWave?.from === p.identity ? wire.lastWave.id : undefined}
              onWave={p.isLocal ? undefined : () => wire.sendWave(p.identity)}
            />
          ))}
        </div>
      </section>
      <Chat wire={wire} names={names} />
    </div>
  );
}

const Tile = memo(function Tile({ participant: p, waved, onWave }: { participant: ParticipantState; waved: number | undefined; onWave?: () => Promise<unknown> }) {
  // A wave lights the sender's tile for a few seconds.
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (waved === undefined) return;
    setLit(true);
    const t = setTimeout(() => setLit(false), 4000);
    return () => clearTimeout(t);
  }, [waved]);
  return (
    <figure className={lit ? 'tile waved' : 'tile'} data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {lit && <span className="wave-note"> waved at you</span>}
        {onWave && (
          <button className="wave" onClick={() => void onWave().catch(() => {})}>
            Wave
          </button>
        )}
      </figcaption>
    </figure>
  );
});

function Chat({ wire, names }: { wire: ReturnType<typeof useWire>; names: Map<string, string> }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const last = wire.lines.at(-1)?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const line = text.trim();
    if (!line || !wire.canSend) return;
    setError('');
    try {
      await wire.sendChat(line);
      setText('');
    } catch (err) {
      setError(`Not sent: ${describe(err as Error)}`);
    }
  }

  const typing = wire.typingIdentities.map((i) => names.get(i) ?? i);
  return (
    <aside className="chat">
      <ol ref={list} className="lines">
        {wire.lines.map((l) => (
          <Line key={l.id} line={l} names={names} />
        ))}
      </ol>
      <p className="typing" aria-live="polite">
        {typing.length > 0 ? `${typing.join(', ')} ${typing.length === 1 ? 'is' : 'are'} typing...` : ''}
      </p>
      <form onSubmit={submit}>
        <input
          aria-label="Message"
          value={text}
          maxLength={TEXT_MAX}
          disabled={!wire.canSend}
          placeholder={wire.canSend ? 'Write a message' : 'Connecting the chat...'}
          onChange={(e) => {
            setText(e.target.value);
            wire.sendTyping();
          }}
        />
        <button disabled={!wire.canSend || !text.trim()}>Send</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}

function Line({ line: l, names }: { line: ChatLine; names: Map<string, string> }) {
  const who = l.isLocal ? 'You' : l.from ? (names.get(l.from) ?? l.from) : 'Notice';
  return (
    <li className={l.isLocal ? 'mine' : undefined}>
      <strong>{who}</strong> {/* Text as React children, never as HTML. */}
      <span className="payload">{l.text}</span>
    </li>
  );
}
