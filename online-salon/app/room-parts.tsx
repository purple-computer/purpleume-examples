'use client';

// What the member's and the host's session pages share: the stage (the host's
// screen and camera large, members on camera beside), and the chat.
import { memo, useState, type FormEvent } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { useMessages, useParticipants, VideoTrack, type ParticipantState } from '@purpleume/react';

export const HOST_IDENTITY = 'host';

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/**
 * Sends with `send`; right after joining, the message channel can still be
 * opening, so not_connected is retried a few times.
 */
export async function sendWithRetry(send: () => Promise<unknown>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await send();
      return;
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

export function Stage() {
  const participants = useParticipants();
  const host = participants.find((p) => p.identity === HOST_IDENTITY);
  const onCamera = participants.filter((p) => p.identity !== HOST_IDENTITY && p.camera);
  return (
    <section aria-label="Stage">
      {!host && <p className="notice">The host has not joined yet.</p>}
      {host?.screen && (
        <figure className="screen" data-source="screen">
          <VideoTrack track={host.screen} />
        </figure>
      )}
      <div className="tiles">
        {host && <Tile participant={host} />}
        {onCamera.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </section>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? 'You' : p.name}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});

/** The member chat, on the topic "chat". */
export function Chat() {
  const { messages, send, canSend } = useMessages('chat');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const payload = text.trim();
    if (!payload) return;
    try {
      await sendWithRetry(() => send(payload));
      setText('');
      setError('');
    } catch (err) {
      setError(describe(err as Error));
    }
  }
  return (
    <aside className="chat" aria-label="Chat">
      <ol id="chat-log">
        {messages.map((m) => (
          <li key={m.id}>
            <strong>{m.isLocal ? 'You' : (m.participant?.name ?? m.from?.identity)}:</strong> {m.payload}
          </li>
        ))}
      </ol>
      <form onSubmit={submit}>
        <input id="chat-text" aria-label="Message" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
        <button disabled={!canSend}>Send</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}
