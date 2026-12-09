import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { type ReceivedMessage, useMessages, useParticipants } from '@purpleume/react';

import { describe } from './describe';

/** Chat lines go on their own topic, so other kinds of messages can share the room. */
export const CHAT_TOPIC = 'chat';
/** How many lines to keep; the oldest go first. */
export const KEEP = 300;
const MAX_LENGTH = 1000;

export function ChatPanel() {
  // The messages of the chat topic that arrived while this panel was mounted,
  // and the ones `send` sent. The room keeps no history.
  const { messages, canSend, state, send } = useMessages(CHAT_TOPIC, { limit: KEEP });
  const participants = useParticipants();
  const [open, setOpen] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  // Lines that arrived while the drawer was closed.
  const [seenId, setSeenId] = useState(-1);
  const lastId = messages.at(-1)?.id ?? -1;
  useEffect(() => {
    if (open) setSeenId(lastId);
  }, [open, lastId]);
  const unread = open ? 0 : messages.filter((m) => m.id > seenId && !m.isLocal).length;

  // Names of the people in the room. Someone who left keeps their identity.
  const names = useMemo(() => new Map(participants.map((p) => [p.identity, p.name ?? p.identity])), [participants]);

  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // Keep the newest line in view.
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lastId]);

  // purpleume:excerpt start
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const line = text.trim();
    if (!line || sending || !canSend) return;
    setSending(true);
    setError('');
    try {
      await send(line);
      setText('');
    } catch (err) {
      // The text stays in the box, so the person can try again.
      setError(`Not sent: ${describe(err as Error)}`);
    } finally {
      setSending(false);
    }
  }
  // purpleume:excerpt end

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter starts a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <aside className={open ? 'chat open' : 'chat'}>
      <button className="chat-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        Chat{unread > 0 && <span className="unread" aria-label={`${unread} unread`}>{unread}</span>}
      </button>
      <div className="chat-body" hidden={!open}>
        <ol ref={list} className="lines">
          {messages.map((m) => (
            <Line key={m.id} message={m} names={names} />
          ))}
        </ol>
        <form onSubmit={submit}>
          <textarea
            aria-label="Message"
            value={text}
            maxLength={MAX_LENGTH}
            rows={2}
            disabled={!canSend}
            placeholder={canSend ? 'Write a message' : state === 'open' ? 'Your token cannot send messages' : 'Connecting the chat...'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button disabled={!canSend || sending || !text.trim()}>Send</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </div>
    </aside>
  );
}

function Line({ message: m, names }: { message: ReceivedMessage; names: Map<string, string> }) {
  const time = new Date(m.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // No sender: your server sent it through the REST API (scripts/notice.mjs).
  if (!m.from) {
    return (
      <li className="system">
        <time>{time}</time> {m.payload}
      </li>
    );
  }
  const who = m.isLocal ? 'You' : (m.participant?.name ?? names.get(m.from.identity) ?? m.from.identity);
  return (
    <li className={m.isLocal ? 'mine' : undefined}>
      <time>{time}</time> <strong>{who}</strong> {/* Text as React children, never as HTML. */}
      <span className="payload">{m.payload}</span>
    </li>
  );
}
