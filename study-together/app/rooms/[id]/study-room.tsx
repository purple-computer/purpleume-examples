'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { PurpleumeError, type Room as RtcRoom, type SendMessageOptions } from '@purpleume/rtc';
import { RoomProvider, useCamera, useMessages, useParticipants, useRoom, useRoomEvent, VideoTrack, type ParticipantState } from '@purpleume/react';

import { apply, clock, decode, DEFAULT_FOCUS, DEFAULT_REST, encode, answers, phaseAt, type Timer } from '@/lib/timer';

export function StudyRoom({ id }: { id: string }) {
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');

  const getToken = useCallback(async () => {
    const res = await fetch(`/api/rooms/${id}/token`, { method: 'POST' });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
    return answer.token as string;
  }, [id]);

  if (!joined) {
    return (
      <>
        <p>Your camera is on while you study. Microphones are off for everyone in this room.</p>
        <button id="join" onClick={() => (setNote(''), setJoined(true))}>
          Join with my camera
        </button>
        {note && <p role="alert">{note}</p>}
      </>
    );
  }
  return (
    <RoomProvider
      getToken={getToken}
      // The timer and the chat travel as room messages.
      options={{ messages: true }}
      onError={(err) => {
        setJoined(false);
        setNote(describe(err));
      }}
      onDisconnected={(reason, err) => {
        setJoined(false);
        setNote(reason === 'client_initiated' ? '' : err ? describe(err) : `You were disconnected: ${reason}.`);
      }}
    >
      <Room />
    </RoomProvider>
  );
}

function describe(err: Error): string {
  if (err instanceof PurpleumeError && err.code === 'limit_exceeded') return 'This room is full right now. Try another one.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/**
 * The room's timer, shared over messages with the topic "timer". Starting or
 * stopping sends the new state to everyone. A page that joins asks with the
 * topic "timer-sync", and a few pages that have the timer answer it.
 */
function useSharedTimer(): { timer: Timer | null; start: (focus: number, rest: number) => void; stop: () => void } {
  const { room } = useRoom();
  const [timer, setTimer] = useState<Timer | null>(null);
  const current = useRef<Timer | null>(null);
  const asked = useRef(false);
  const set = (t: Timer | null) => {
    current.current = t;
    setTimer(t);
  };

  // purpleume:excerpt start
  useRoomEvent('message', (m) => {
    // Only messages from participants; anyone in the room may send, so the
    // payload is checked before it is used.
    if (!room || !m.from) return;
    if (m.topic === 'timer') {
      const message = decode(m.payload);
      if (message) set(apply(message, Date.now()));
    } else if (m.topic === 'timer-sync' && current.current) {
      const others = [...room.remoteParticipants.values()].map((p) => p.identity);
      if (answers(room.localParticipant.identity, others, m.from.identity)) {
        void send(room, encode('state', current.current, Date.now()), { topic: 'timer', to: m.from.identity });
      }
    }
  });

  // Ask for the timer once messages are open: after joining, and again after
  // a reconnect, in case it changed meanwhile.
  const ask = useCallback(() => {
    if (room?.messagesState === 'open') void send(room, '{}', { topic: 'timer-sync' });
  }, [room]);
  useRoomEvent('messagesState', (e) => e.state === 'open' && ask());
  useEffect(() => {
    if (!asked.current && room?.messagesState === 'open') {
      asked.current = true;
      ask();
    }
  }, [room, ask]);
  // purpleume:excerpt end

  return {
    timer,
    start(focus, rest) {
      const t = { focus, rest, startedAt: Date.now() };
      set(t);
      if (room) void send(room, encode('start', t, Date.now()), { topic: 'timer' });
    },
    stop() {
      set(null);
      if (room) void send(room, encode('stop', null, Date.now()), { topic: 'timer' });
    },
  };
}

/** Sends a message; a page that is still connecting its messages just misses this one. */
async function send(room: RtcRoom, payload: string, options: SendMessageOptions): Promise<void> {
  try {
    await room.sendMessage(payload, options);
  } catch (err) {
    console.warn('Message not sent:', (err as Error).message);
  }
}

function Room() {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const { timer, start, stop } = useSharedTimer();
  const chat = useMessages('chat');
  const [now, setNow] = useState(() => Date.now());
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
  }, [state, camera]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  const phase = phaseAt(timer, now);
  const chatOpen = phase.phase !== 'focus';
  return (
    <>
      <section className={`timer ${phase.phase}`} aria-label="Timer">
        <p id="phase">
          {phase.phase === 'idle' ? 'No timer running' : `${phase.phase === 'focus' ? 'Focus' : 'Break'} ${clock(phase.remainingMs)} (round ${phase.round})`}
        </p>
        {timer ? (
          <button id="stop-timer" onClick={stop}>
            Stop the timer
          </button>
        ) : (
          <button id="start-timer" onClick={() => start(DEFAULT_FOCUS, DEFAULT_REST)}>
            Start {DEFAULT_FOCUS}/{DEFAULT_REST}
          </button>
        )}
      </section>
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
      <section className="chat" aria-label="Break chat">
        <ol>
          {chat.messages.map((m) => (
            <li key={m.id}>
              <b>{m.isLocal ? 'You' : (m.participant?.name ?? 'Someone')}:</b> {m.payload}
            </li>
          ))}
        </ol>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void chat.send(text.slice(0, 300)).catch((err: Error) => setNote(describe(err)));
            setText('');
          }}
        >
          <input
            id="chat"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={300}
            disabled={!chatOpen || !chat.canSend}
            placeholder={chatOpen ? 'Say something during the break' : 'Chat opens at the break'}
            aria-label="Message"
          />{' '}
          <button disabled={!chatOpen || !chat.canSend || !text.trim()}>Send</button>
        </form>
      </section>
      <p className="controls">
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Stop camera' : 'Start camera'}</button>{' '}
        <button id="leave" onClick={() => void disconnect()}>
          Leave
        </button>
      </p>
      {note && <p role="alert">{note}</p>}
    </>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  const goal = goalOf(p.metadata);
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? 'You'} (you)` : (p.name ?? 'Someone')}
        {goal && <span className="goal"> &middot; {goal}</span>}
      </figcaption>
    </figure>
  );
});

/** The goal line the server put in the token's metadata. */
function goalOf(metadata: string | undefined): string {
  try {
    const goal: unknown = JSON.parse(metadata ?? '{}').goal;
    return typeof goal === 'string' ? goal : '';
  } catch {
    return '';
  }
}
