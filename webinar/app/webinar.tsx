'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName } from '@purpleume/rtc';

import { isPresenter, MAX_QUESTION, type Question, type Role, type StageQuestion } from '@/lib/roles';
import { Media } from './media';

// The room object changes in place; after these events there is something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

type Incoming = { key: string; text: string; asker: string };

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

export function Webinar({ role, name }: { role: Role; name: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [onStage, setOnStage] = useState<StageQuestion[]>([]);
  const [note, setNote] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const started = useRef(false);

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
      r.on('disconnected', ({ reason }) => setStatus(`The webinar ended for you: ${reason}.`));
      r.on('message', ({ topic, payload, from, participant }) => {
        // Questions come from attendees, to presenters only (see `to` below).
        if (topic === 'question' && from && role === 'presenter') {
          const q = parse<Question>(payload);
          if (!q || typeof q.text !== 'string' || typeof q.id !== 'string') return;
          const key = `${from.identity}:${q.id}`;
          const text = q.text.slice(0, MAX_QUESTION);
          setIncoming((list) => (list.some((x) => x.key === key) ? list : [...list, { key, text, asker: participant?.name ?? from.identity }]));
        }
        // Stage and votes are sent by the server only: no `from`.
        if (topic === 'stage' && !from) {
          const q = parse<StageQuestion>(payload);
          if (!q) return;
          setOnStage((list) => (list.some((x) => x.key === q.key) ? list : [q, ...list]));
          setIncoming((list) => list.filter((x) => x.key !== q.key));
        }
        if (topic === 'votes' && !from) {
          const v = parse<{ key: string; votes: number }>(payload);
          if (v) setOnStage((list) => list.map((q) => (q.key === v.key ? { ...q, votes: Math.max(q.votes, v.votes) } : q)));
        }
      });
      setStatus(role === 'presenter' ? 'Live: you are presenting.' : 'Watching.');
      // Questions approved before this page joined.
      const res = await fetch('/api/stage');
      if (res.ok) setOnStage((await res.json()).questions);
      if (role === 'presenter') {
        try {
          await r.localParticipant.publishCamera();
          await r.localParticipant.publishMicrophone();
        } catch (err) {
          setNote(`Camera or microphone: ${message(err)}`);
        }
      }
    })();
    return () => void r?.disconnect();
  }, [role]);

  if (!room) return <p role="status">{status}</p>;

  const presenters = [room.localParticipant, ...room.remoteParticipants.values()].filter((p) => isPresenter(p.identity));
  const screen = presenters.map((p) => p.getPublication('screen')).find((pub) => pub?.track);
  const sharing = !!room.localParticipant.getPublication('screen');
  const canSend = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  async function toggleSlides() {
    try {
      if (sharing) await room!.localParticipant.unpublish('screen');
      // From a click: browsers ask which tab or window to share.
      else await room!.localParticipant.publishScreen();
    } catch (err) {
      setNote(`Share slides: ${message(err)}`);
    }
    refresh();
  }

  async function ask(text: string) {
    // To the presenters only: other attendees do not see unapproved questions.
    const to = [...room!.remoteParticipants.values()].filter((p) => isPresenter(p.identity)).map((p) => p.identity).slice(0, 16);
    if (to.length === 0) return setNote('No presenter is in the room yet.');
    try {
      const q: Question = { id: crypto.randomUUID().slice(0, 8), text: text.slice(0, MAX_QUESTION) };
      await room!.sendMessage(JSON.stringify(q), { topic: 'question', to });
      setNote('Your question was sent to the presenters.');
    } catch (err) {
      setNote(`The question was not sent: ${message(err)}`);
    }
  }

  async function approve(q: Incoming) {
    const res = await post('/api/stage', q);
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? 'Not approved.');
  }

  async function upvote(key: string) {
    const res = await post('/api/vote', { key });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setNote(body.error ?? 'The vote did not count.');
  }

  return (
    <main className={role}>
      <p role="status" id="status">
        {room.state === 'reconnecting' ? 'Reconnecting...' : status} {name} · {room.remoteParticipants.size + 1} in the room
        {note && <span className="note"> {note}</span>}
      </p>
      <div className="controls">
        {role === 'presenter' && (
          <button id="slides" onClick={() => void toggleSlides()}>
            {sharing ? 'Stop sharing' : 'Share slides'}
          </button>
        )}
        {room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
        <button onClick={() => void room.disconnect()}>Leave</button>
      </div>

      <section className="stage">
        {screen?.track && (
          <figure className="slides">
            <Media track={screen.track} />
          </figure>
        )}
        <div className="cameras">
          {presenters.map((p) => (
            <Presenter key={p.identity} participant={p} />
          ))}
          {presenters.length === 0 && <p className="wait">The presenters have not joined yet.</p>}
        </div>
      </section>

      <section className="qa" aria-label="Questions">
        <h2>Questions</h2>
        <ol id="on-stage">
          {[...onStage].sort((a, b) => b.votes - a.votes).map((q) => (
            // Text is rendered as text: React escapes it.
            <li key={q.key}>
              <b>{q.asker}:</b> {q.text} <span className="votes">{q.votes} ▲</span>{' '}
              {role === 'attendee' && <button onClick={() => void upvote(q.key)}>Upvote</button>}
            </li>
          ))}
        </ol>
        {role === 'attendee' && <Ask disabled={!canSend} onAsk={ask} />}
        {role === 'presenter' && (
          <>
            <h3>Waiting for approval</h3>
            <ul id="incoming">
              {incoming.map((q) => (
                <li key={q.key}>
                  <b>{q.asker}:</b> {q.text}{' '}
                  <button onClick={() => void approve(q)}>Approve</button>{' '}
                  <button onClick={() => setIncoming((l) => l.filter((x) => x.key !== q.key))}>Dismiss</button>
                </li>
              ))}
              {incoming.length === 0 && <li className="wait">No questions yet.</li>}
            </ul>
            <Attendance />
          </>
        )}
      </section>
    </main>
  );
}

function Presenter({ participant: p }: { participant: LocalParticipant | RemoteParticipant }) {
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');
  return (
    <figure data-identity={p.identity}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {!p.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>{p.isLocal ? `${p.name} (you)` : p.name}</figcaption>
    </figure>
  );
}

function Ask({ disabled, onAsk }: { disabled: boolean; onAsk: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <form
      id="ask"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void onAsk(text.trim());
        setText('');
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_QUESTION} placeholder="Ask the presenters a question" aria-label="Question" disabled={disabled} />{' '}
      <button disabled={disabled || !text.trim()}>Ask</button>
    </form>
  );
}

function Attendance() {
  const [rows, setRows] = useState<{ identity: string; name?: string; seconds: number; present: boolean }[] | null>(null);
  async function load() {
    const res = await fetch('/api/attendance');
    if (res.ok) setRows((await res.json()).attendees);
  }
  return (
    <details onToggle={(e) => (e.currentTarget.open ? void load() : undefined)}>
      <summary>Attendance (from webhooks)</summary>
      {rows && rows.length === 0 && <p>Nothing yet. Set up the webhook endpoint (see the README).</p>}
      {rows && rows.length > 0 && (
        <ul>
          {rows.map((r) => (
            <li key={r.identity}>
              {r.name ?? r.identity}: {Math.round(r.seconds / 60)} min{r.present ? ', here now' : ''}
            </li>
          ))}
        </ul>
      )}
    </details>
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
