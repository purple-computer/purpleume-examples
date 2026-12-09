'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName } from '@purpleume/rtc';

import { ANSWER_TOPIC, CHAT_TOPIC, MAX_CONTEXT, MAX_LINE, MENTION, questionIn, TYPING_TOPIC, type Answer } from '@/lib/chat';
import { Media } from './media';

// The room object changes in place; after these events there is something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

/** A line of the chat panel. Assistant lines are keyed by the question's id. */
interface Line {
  key: string;
  name: string;
  text: string;
  assistant?: boolean;
}

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

export function ChatRoom({ name }: { name: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [lines, setLines] = useState<Line[]>([]);
  const [typing, setTyping] = useState<Answer[]>([]);
  const [note, setNote] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const started = useRef(false);
  /** Ids of the answers that arrived from the server. */
  const finished = useRef(new Set<string>());

  /** Adds a line, or replaces the line with the same key (an answer that was streaming). */
  const put = (line: Line) => setLines((list) => upsert(list, line));

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let r: Room | undefined;
    (async () => {
      try {
        r = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        return setStatus(`Could not join: ${message(err)}`);
      }
      setRoom(r);
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('disconnected', ({ reason }) => setStatus(`You left the room: ${reason}.`));
      r.on('message', ({ topic, payload, from, participant }) => {
        if (topic === CHAT_TOPIC && from) {
          put({ key: `${from.identity}:${crypto.randomUUID()}`, name: participant?.name ?? from.identity, text: payload.slice(0, MAX_LINE) });
          return;
        }
        // The assistant's topics are sent by the server only: no `from`.
        if (from) return;
        const a = parse<Answer>(payload);
        if (!a || typeof a.id !== 'string' || typeof a.text !== 'string') return;
        if (topic === TYPING_TOPIC) setTyping((list) => [...list.filter((t) => t.id !== a.id), a]);
        if (topic === ANSWER_TOPIC) {
          finished.current.add(a.id);
          setTyping((list) => list.filter((t) => t.id !== a.id));
          put({ key: a.id, name: 'Assistant', text: a.text, assistant: true });
        }
      });
      setStatus('In the room.');
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setNote(`Camera or microphone: ${message(err)}`);
      }
    })();
    return () => void r?.disconnect();
  }, []);

  if (!room) return <p role="status">{status}</p>;
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  const canSend = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  async function send(text: string) {
    try {
      // Everyone sees the line, a question to the assistant included.
      await sendWithRetry(room!, text);
      put({ key: crypto.randomUUID(), name: `${name} (you)`, text });
    } catch (err) {
      return setNote(`The message was not sent: ${message(err)}`);
    }
    const question = questionIn(text);
    if (question) await ask(question);
  }

  /** Sends the question to /api/assistant and shows the answer as it streams in. */
  async function ask(question: string) {
    const id = crypto.randomUUID();
    // The recent chat, without the question itself, as context for the model.
    const context = lines.slice(-MAX_CONTEXT).map((l) => ({ name: l.name.replace(/ \(you\)$/, ''), text: l.text }));
    const res = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, question, context }),
    });
    if (!res.ok || !res.body) return setNote((await res.json().catch(() => ({}))).error ?? `The assistant did not answer (${res.status}).`);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += value;
      const shown = text;
      // Once the finished answer came as a room message, it stays.
      setLines((list) => (finished.current.has(id) ? list : upsert(list, { key: id, name: 'Assistant', text: shown, assistant: true })));
    }
  }

  return (
    <main>
      <p role="status" id="status">
        {room.state === 'reconnecting' ? 'Reconnecting...' : status} {name} · {people.length} in the room
        {note && <span className="note"> {note}</span>}
      </p>
      <div className="controls">
        {room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
        <button onClick={() => void room.disconnect()}>Leave</button>
      </div>
      <div className="room">
        <section className="tiles" aria-label="People">
          {people.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
        </section>
        <section className="chat" aria-label="Chat">
          <ol id="lines">
            {lines.map((l) => (
              // Text is rendered as text: React escapes it.
              <li key={l.key} className={l.assistant ? 'assistant' : undefined} data-key={l.key}>
                <b>{l.name}:</b> {l.text}
              </li>
            ))}
          </ol>
          <p className="typing" id="typing">
            {typing.length > 0 && `The assistant is answering ${typing.map((t) => t.askedBy).join(', ')}...`}
          </p>
          <Compose disabled={!canSend} onSend={send} />
        </section>
      </div>
    </main>
  );
}

/** Adds or replaces the line with the same key. */
function upsert(list: Line[], line: Line): Line[] {
  return list.some((l) => l.key === line.key) ? list.map((l) => (l.key === line.key ? line : l)) : [...list, line];
}

/**
 * Messages can answer not_connected for a moment just after the room opens:
 * the first send is tried again a few times.
 */
async function sendWithRetry(room: Room, text: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await room.sendMessage(text, { topic: CHAT_TOPIC });
      return;
    } catch (err) {
      if (i >= 4 || !(err instanceof PurpleumeError) || err.code !== 'not_connected') throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

function Tile({ participant: p }: { participant: LocalParticipant | RemoteParticipant }) {
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  return (
    <figure data-identity={p.identity} className={p.isLocal ? 'local' : 'remote'}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {!p.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>{p.isLocal ? `${p.name} (you)` : p.name}</figcaption>
    </figure>
  );
}

function Compose({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <form
      id="compose"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void onSend(text.trim());
        setText('');
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_LINE} placeholder={`Write, or ask "${MENTION} ..."`} aria-label="Message" disabled={disabled} />
      <button disabled={disabled || !text.trim()}>Send</button>
    </form>
  );
}

function parse<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}
