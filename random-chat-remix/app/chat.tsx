// The chat, in the browser: matching, the call, skip, report and text chat.
// The server side is in the resource routes under app/routes/api.*.
import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, Track } from '@purpleume/rtc';

type Phase = 'idle' | 'searching' | 'connecting' | 'talking' | 'stopped';
type Line = { from: 'you' | 'them'; text: string; at: number };

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

/** How long to wait for the other person to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;

async function post(path: string): Promise<Response> {
  return fetch(path, { method: 'POST' });
}

// With getToken, the SDK can fetch a new token when it has to reconnect.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function Chat() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState<string>('');
  const [room, setRoom] = useState<Room | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  // Every search, call and stop gets a new number. Work started for an older
  // number stops as soon as it notices.
  const generation = useRef(0);
  const current = useRef<Room | null>(null);

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
    await post('/api/leave');
  }

  async function search(gen: number, why: string): Promise<void> {
    setLines([]);
    setNote(why);
    setPhase('searching');
    while (gen === generation.current) {
      const res = await post('/api/match');
      if (gen !== generation.current) return;
      const body = await res.json().catch(() => ({}));
      if (res.status === 403) return stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
      if (res.status === 429) {
        await sleep(5000);
        continue;
      }
      if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
      if (body.status === 'matched') return connect(gen, body.token);
      await sleep(1000);
    }
  }

  async function connect(gen: number, token: string): Promise<void> {
    setPhase('connecting');
    let r: Room;
    try {
      r = await Room.connect(token, { getToken, messages: true });
    } catch (err) {
      if (gen !== generation.current) return;
      if (spendingLimit(err)) return stopWith(SPENDING_LIMIT_NOTE);
      return next(`Could not connect: ${message(err)}`);
    }
    if (gen !== generation.current) {
      await r.disconnect();
      return;
    }
    current.current = r;
    setRoom(r);

    for (const event of REFRESH_ON) r.on(event, refresh);
    r.on('participantJoined', () => setPhase('talking'));
    r.on('participantLeft', ({ reason }) => {
      if (gen !== generation.current) return;
      const why = reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? 'The other person was removed.' : 'The other person left.';
      void next(why);
    });
    r.on('message', ({ payload, from }) => {
      if (from) setLines((l) => [...l, { from: 'them', text: payload, at: Date.now() }]);
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      // The room was closed because your purpleUMe account reached its
      // spending limit: searching again would not help.
      if (spendingLimit(error)) return stopWith(SPENDING_LIMIT_NOTE);
      // Removed by the server: reported, or flagged by moderation.
      if (reason === 'kicked') return stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
      void next(`The call ended: ${reason}.`);
    });

    setPhase(r.remoteParticipants.size > 0 ? 'talking' : 'connecting');
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen !== generation.current) return;
      return stopWith(`Camera or microphone: ${message(err)}`);
    }

    // The other person may have closed the page just after the match.
    await sleep(PEER_TIMEOUT_MS);
    if (gen === generation.current && r.remoteParticipants.size === 0) void next('The other person did not connect.');
  }

  async function next(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    if (gen === generation.current) void search(gen, why);
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setNote(why);
    setPhase('stopped');
  }

  async function report(): Promise<void> {
    const res = await post('/api/report');
    await next(res.ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
  }

  async function send(text: string): Promise<void> {
    const r = current.current;
    if (!r || !text.trim()) return;
    try {
      // Right after the channel opens, a send can still fail with
      // not_connected: try a few more times before giving up.
      for (let attempt = 1; ; attempt++) {
        try {
          await r.sendMessage(text, { topic: 'chat' });
          break;
        } catch (err) {
          if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt === 3 || current.current !== r) throw err;
          await sleep(500 * attempt);
        }
      }
      setLines((l) => [...l, { from: 'you', text, at: Date.now() }]);
    } catch (err) {
      setNote(`The message was not sent: ${message(err)}`);
    }
  }

  // Leaving the page leaves the call and the queue, and turns the camera off.
  useEffect(() => {
    const leave = () => navigator.sendBeacon('/api/leave');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  const peer = room ? [...room.remoteParticipants.values()][0] : undefined;
  const inCall = phase === 'connecting' || phase === 'talking';

  return (
    <>
      <p role="status" className="status">
        {phase === 'idle' && 'Press Start to meet someone.'}
        {phase === 'searching' && 'Looking for someone...'}
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'talking' && (room?.state === 'reconnecting' ? 'Reconnecting...' : 'Connected. Say hello.')}
        {phase === 'stopped' && 'Stopped.'}
        {note && <span className="note"> {note}</span>}
      </p>
      {room && moderationPaused(room) && (
        <p role="status" className="paused">
          Moderation is paused, so video in this call is not being checked right now.
        </p>
      )}

      <div className="controls">
        {(phase === 'idle' || phase === 'stopped') && (
          <button onClick={() => void search(++generation.current, '')}>Start</button>
        )}
        {inCall && <button onClick={() => void next('You skipped.')}>Next</button>}
        {phase === 'talking' && peer && <button onClick={() => void report()}>Report</button>}
        {(phase === 'searching' || inCall) && <button onClick={() => void stopWith('')}>Stop</button>}
        {room && room.playbackBlockedElements.length > 0 && (
          // Some browsers do not play sound until the user clicks something.
          <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
        )}
      </div>

      <div className="stage">
        <Tile participant={peer} label="Stranger" />
        <Tile participant={room?.localParticipant} label="You" />
      </div>

      {room && <ChatBox lines={lines} canSend={room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages} onSend={send} />}
    </>
  );
}

const SPENDING_LIMIT_NOTE = 'Video chat is not available right now: this site reached its monthly spending limit. Try again later.';

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
function moderationPaused(room: Room): boolean {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused');
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

function Tile({ participant, label }: { participant: LocalParticipant | RemoteParticipant | undefined; label: string }) {
  const camera = participant?.getPublication('camera');
  const microphone = participant?.getPublication('microphone');
  // purpleUMe blurs or blacks out flagged video by itself (see the README).
  // These are only the words next to it.
  const flagged = camera?.moderation === 'flagged';
  return (
    <figure>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {participant && !participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {label}
        {flagged && (participant?.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation')}
      </figcaption>
    </figure>
  );
}

function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  return track.kind === 'video' ? <video ref={ref} playsInline muted /> : <audio ref={ref} />;
}

function ChatBox({ lines, canSend, onSend }: { lines: Line[]; canSend: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <section className="chat" aria-label="Chat">
      <ol>
        {lines.map((line, i) => (
          // Text is rendered as text: React escapes it.
          <li key={i} className={line.from}>
            <b>{line.from === 'you' ? 'You' : 'Stranger'}:</b> {line.text}
          </li>
        ))}
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSend(text.slice(0, 500));
          setText('');
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Type a message" disabled={!canSend} aria-label="Message" />{' '}
        <button disabled={!canSend || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
