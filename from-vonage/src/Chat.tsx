import { useMemo, useState, type FormEvent } from 'react';
import { useMessages, useParticipants } from '@purpleume/react';

import { describe } from './describe';
import { decodeSignal, encodeSignal, SIGNAL_TYPE, TEXT_MAX } from './signal';

// Was:
//   session.signal({ type: 'chat', data: text, to: connection }, callback);
//   session.on('signal:chat', (event) => addLine(event.from, event.data));
// The signal type is the topic, `to` takes identities instead of a
// connection, and `from` is the sender's identity, filled in by purpleUMe.
export function Chat() {
  const chat = useMessages(SIGNAL_TYPE, { limit: 300 });
  const participants = useParticipants();
  const others = participants.filter((p) => !p.isLocal);
  const names = useMemo(() => new Map(participants.map((p) => [p.identity, p.name ?? p.identity])), [participants]);
  const [text, setText] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const line = text.trim();
    if (!line) return;
    setError('');
    try {
      // Without `to`, everyone (Vonage: signal without `to`); with it, those identities only.
      await chat.send(encodeSignal(line), to ? { to: [to] } : undefined);
      setText('');
    } catch (err) {
      setError(`Not sent: ${describe(err as Error)}`);
    }
  }

  return (
    <aside className="chat">
      <h2>Messages</h2>
      <ol className="lines">
        {chat.messages.map((m) => {
          const body = decodeSignal(m.payload);
          if (!body) return null;
          const who = m.isLocal ? 'You' : m.from ? (names.get(m.from.identity) ?? m.from.identity) : 'Notice';
          return (
            <li key={m.id} className={m.isLocal ? 'mine' : undefined}>
              {/* Text as React children, never as HTML. */}
              <strong>{who}</strong> <span className="payload">{body.text}</span>
            </li>
          );
        })}
      </ol>
      <form onSubmit={submit}>
        <select aria-label="To" id="to" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Everyone</option>
          {others.map((p) => (
            <option key={p.identity} value={p.identity}>
              {p.name ?? p.identity}
            </option>
          ))}
        </select>
        <input
          id="message"
          aria-label="Message"
          value={text}
          maxLength={TEXT_MAX}
          disabled={!chat.canSend}
          placeholder={chat.canSend ? 'Write a message' : 'Connecting...'}
          onChange={(e) => setText(e.target.value)}
        />
        <button id="send" disabled={!chat.canSend || !text.trim()}>
          Send
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}
