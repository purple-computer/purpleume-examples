'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName } from '@purpleume/rtc';

import { LANGUAGES, type Cue, type Pairing } from '@/lib/languages';
import { Media } from './media';

type Phase = 'searching' | 'connecting' | 'talking' | 'ended' | 'stopped';
type Note = { key: number; from: 'you' | 'partner'; text: string };

const REFRESH_ON: RoomEventName[] = ['participantJoined', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

const post = (path: string, body?: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

export function Exchange({ profile, onEdit }: { profile: { name: string; speaks: string; learns: string }; onEdit: () => void }) {
  const [phase, setPhase] = useState<Phase>('searching');
  const [status, setStatus] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [offset, setOffset] = useState(0);
  const [language, setLanguage] = useState('');
  const [banner, setBanner] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const generation = useRef(0);
  const current = useRef<Room | null>(null);
  const seq = useRef(0);

  async function hangUp(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    if (r) await r.disconnect();
    await post('/api/leave');
  }

  async function search(gen: number, why: string): Promise<void> {
    setStatus(why);
    setPhase('searching');
    setPairing(null);
    setNotes([]);
    setBanner('');
    while (gen === generation.current) {
      const res = await post('/api/match');
      if (gen !== generation.current) return;
      const body = await res.json().catch(() => ({}));
      if (res.status === 403) return stopWith('You cannot be matched right now: you were reported.');
      if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
      if (body.status === 'matched') return connect(gen, body.token, body as Pairing);
      await sleep(1000);
    }
  }

  async function connect(gen: number, token: string, p: Pairing): Promise<void> {
    setPhase('connecting');
    // Count on the server's clock: the same remaining time on both screens.
    const offset = p.now - Date.now();
    setOffset(offset);
    setPairing(p);
    setLanguage(Date.now() + offset >= p.switchAt ? p.second : p.first);
    let r: Room;
    try {
      r = await Room.connect(token, { getToken, messages: true });
    } catch (err) {
      if (gen !== generation.current) return;
      return next(`Could not connect: ${message(err)}`);
    }
    if (gen !== generation.current) return void r.disconnect();
    current.current = r;
    setRoom(r);
    for (const e of REFRESH_ON) r.on(e, refresh);
    r.on('participantJoined', () => setPhase('talking'));
    r.on('participantLeft', ({ reason }) => {
      if (gen !== generation.current || reason === 'timeout' || reason === 'reconnect') return;
      void next(reason === 'kicked' || reason === 'banned' ? 'Your partner was removed.' : 'Your partner left.');
    });
    r.on('message', ({ topic, payload, from }) => {
      if (topic === 'notes' && from) setNotes((n) => [...n, { key: ++seq.current, from: 'partner', text: payload.slice(0, 300) }]);
      // Cues come from the server only: no `from`.
      if (topic === 'cue' && !from) {
        const cue = parse<Cue>(payload);
        if (cue?.kind === 'switch' && cue.language) {
          setLanguage(cue.language);
          setBanner(`Half time: switch to ${LANGUAGES[cue.language] ?? cue.language}.`);
        }
        if (cue?.kind === 'end') {
          ++generation.current;
          setBanner('Time is up. Thank you both!');
          setPhase('ended');
        }
      }
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation.current) return;
      if (reason === 'room_closed') return void (++generation.current, setPhase('ended'));
      if (reason === 'kicked') return stopWith(`You were removed from the session${error?.reason ? ` (${error.reason})` : ''}.`);
      void next(`The call ended: ${reason}.`);
    });
    setPhase(r.remoteParticipants.size > 0 ? 'talking' : 'connecting');
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      setStatus(`Camera or microphone: ${message(err)}`);
    }
  }

  async function next(why: string): Promise<void> {
    const gen = ++generation.current;
    await hangUp();
    if (gen === generation.current) void search(gen, why);
  }

  async function stopWith(why: string): Promise<void> {
    ++generation.current;
    await hangUp();
    setStatus(why);
    setPhase('stopped');
  }

  async function report(): Promise<void> {
    const res = await post('/api/report');
    await next(res.ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
  }

  async function sendNote(text: string): Promise<void> {
    try {
      await current.current!.sendMessage(text.slice(0, 300), { topic: 'notes' });
      setNotes((n) => [...n, { key: ++seq.current, from: 'you', text }]);
    } catch (err) {
      setStatus(`Not sent: ${message(err)}`);
    }
  }

  // Start searching at once, and leave the queue when the page goes away.
  useEffect(() => {
    void search(++generation.current, '');
    const leave = () => navigator.sendBeacon('/api/leave');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      ++generation.current;
      void current.current?.disconnect();
    };
  }, []);

  const partner = room ? [...room.remoteParticipants.values()][0] : undefined;
  const canSend = !!room && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;

  return (
    <main>
      <p role="status" id="status">
        {phase === 'searching' && `Looking for a partner who speaks ${LANGUAGES[profile.learns]} and learns ${LANGUAGES[profile.speaks]}...`}
        {phase === 'connecting' && 'Connecting...'}
        {phase === 'talking' && (room?.state === 'reconnecting' ? 'Reconnecting...' : `Talking with ${pairing?.partner.name}.`)}
        {phase === 'ended' && 'The session is over.'}
        {phase === 'stopped' && 'Stopped.'}
        {status && <span className="note"> {status}</span>}
      </p>
      {banner && (
        <p className="banner" id="banner">
          {banner}
        </p>
      )}
      {pairing && (phase === 'connecting' || phase === 'talking') && <Clock pairing={pairing} offset={offset} language={language} />}

      <div className="controls">
        {(phase === 'connecting' || phase === 'talking' || phase === 'ended') && (
          <button id="next" onClick={() => void next('')}>
            Next partner
          </button>
        )}
        {phase === 'talking' && (
          <button id="report" onClick={() => void report()}>
            Report
          </button>
        )}
        {(phase === 'searching' || phase === 'connecting' || phase === 'talking') && <button onClick={() => void stopWith('')}>Stop</button>}
        {(phase === 'stopped' || phase === 'ended') && <button onClick={onEdit}>Change languages</button>}
        {phase === 'stopped' && <button onClick={() => void search(++generation.current, '')}>Search again</button>}
        {room && room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
      </div>

      {room && (
        <div className="stage">
          <Tile participant={partner} label={pairing ? `${pairing.partner.name} (speaks ${LANGUAGES[pairing.partner.speaks]})` : 'Partner'} />
          <Tile participant={room.localParticipant} label="You" />
        </div>
      )}
      {room && (
        <section className="notes" aria-label="Shared notes">
          <h2>Notes</h2>
          <ol id="notes">
            {notes.map((n) => (
              <li key={n.key} className={n.from}>
                <b>{n.from === 'you' ? 'You' : pairing?.partner.name}:</b> {n.text}
              </li>
            ))}
          </ol>
          <NoteBox disabled={!canSend} onSend={sendNote} />
        </section>
      )}
    </main>
  );
}

/** The session clock, counted from the server's times. */
function Clock({ pairing: p, offset, language: lang }: { pairing: Pairing; offset: number; language: string }) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() + offset), 500);
    return () => clearInterval(timer);
  }, [offset]);
  // Ask the server for the cues; it checks its own clock and sends each once.
  const asked = useRef({ switch: false, end: false });
  useEffect(() => {
    if (now >= p.switchAt && !asked.current.switch) {
      asked.current.switch = true;
      void post('/api/cue', { kind: 'switch' });
    }
    if (now >= p.endAt && !asked.current.end) {
      asked.current.end = true;
      void post('/api/cue', { kind: 'end' });
    }
  }, [now, p.switchAt, p.endAt]);
  const left = Math.max(0, Math.ceil((p.endAt - now) / 1000));
  return (
    <p className="clock" id="clock">
      Speak <b>{LANGUAGES[lang] ?? lang}</b> · {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left
      {now < p.switchAt && ` · switch in ${fmt(Math.ceil((p.switchAt - now) / 1000))}`}
    </p>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function Tile({ participant, label }: { participant: LocalParticipant | RemoteParticipant | undefined; label: string }) {
  const camera = participant?.getPublication('camera');
  const microphone = participant?.getPublication('microphone');
  return (
    <figure>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {participant && !participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>{participant ? label : 'Waiting for your partner'}</figcaption>
    </figure>
  );
}

function NoteBox({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <form
      id="note"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void onSend(text.trim());
        setText('');
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="A word or a correction" aria-label="Note" disabled={disabled} /> <button disabled={disabled || !text.trim()}>Add</button>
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
