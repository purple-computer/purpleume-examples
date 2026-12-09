import { useMemo, useState, type FormEvent } from 'react';
import { useMessages, useParticipants } from '@purpleume/react';

import { CHAT_TOPIC, decodeChat, encodeChat, senderLabel, TEXT_MAX } from './chatPayload';
import { describe } from './describe';

// Was: a DataProducer with the label 'chat' on the send transport, a
// DataConsumer for each other peer's (newDataConsumer from your server), and
// your own list of lines. useMessages keeps the list for you, with what you
// sent included, and `send` returns a promise that rejects when the message
// was not sent.
export function Chat() {
  const chat = useMessages(CHAT_TOPIC, { limit: 300 });
  const participants = useParticipants();
  const names = useMemo(() => new Map(participants.map((p) => [p.identity, p.name ?? p.identity])), [participants]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const lines = useMemo(
    () =>
      chat.messages.flatMap((m) => {
        const body = decodeChat(m.payload);
        return body ? [{ id: m.id, text: body.text, who: senderLabel(m.from, m.isLocal, names), mine: m.isLocal }] : [];
      }),
    [chat.messages, names],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    const line = text.trim();
    if (!line) return;
    setError('');
    try {
      await chat.send(encodeChat(line));
      setText('');
    } catch (err) {
      setError(`Not sent: ${describe(err as Error)}`);
    }
  }

  return (
    <aside className="chat">
      <h2>Chat</h2>
      <ol className="lines">
        {lines.map((l) => (
          <li key={l.id} className={l.mine ? 'mine' : undefined}>
            {/* Text as React children, never as HTML. */}
            <strong>{l.who}</strong> <span className="payload">{l.text}</span>
          </li>
        ))}
      </ol>
      <form onSubmit={submit}>
        <input
          id="message"
          aria-label="Message"
          value={text}
          maxLength={TEXT_MAX}
          disabled={!chat.canSend}
          placeholder={chat.canSend ? 'Write a message' : 'Connecting the chat...'}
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
