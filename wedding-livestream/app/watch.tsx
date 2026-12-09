'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { RoomEventName } from '@purpleume/rtc';

import { MAX_ENTRY, VENUE_IDENTITY, type Entry } from '@/lib/shared';
import { Media } from './media';

// The room object changes in place; after these events there is something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'playbackBlocked'];

async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

/** Keeps the screen on while the ceremony plays, where the browser allows it. */
function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    const take = () => {
      if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => (lock = l), () => {});
    };
    take();
    // The lock goes when the page is hidden; take it again when it comes back.
    document.addEventListener('visibilitychange', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      void lock?.release();
    };
  }, [on]);
}

export function Watch({ household, names }: { household: string; names: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState('Connecting...');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [note, setNote] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const started = useRef(false);
  const add = (list: Entry[]) => setEntries((old) => [...old, ...list.filter((e) => !old.some((o) => o.id === e.id))].sort((a, b) => a.at - b.at));

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let r: Room | undefined;
    (async () => {
      try {
        r = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        return setStatus(`Could not open the stream: ${message(err)}`);
      }
      setRoom(r);
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('disconnected', ({ reason }) => {
        setRoom(null);
        setStatus(reason === 'room_closed' ? 'The stream has ended. Thank you for watching!' : `The stream stopped: ${reason}. Reload the page to watch again.`);
      });
      // Guest book entries are sent by the server only: no `from`.
      r.on('message', ({ topic, payload, from }) => {
        if (topic !== 'guestbook' || from) return;
        const entry = parse(payload);
        if (entry) add([entry]);
      });
      setStatus('');
      // Entries written before this page opened.
      const res = await fetch('/api/guestbook');
      if (res.ok) add((await res.json()).entries);
    })();
    return () => void r?.disconnect();
  }, []);

  useWakeLock(room !== null);

  async function write(form: FormData) {
    setNote('');
    const res = await fetch('/api/guestbook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: form.get('text') }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setNote(body.error ?? `The server answered ${res.status}.`);
    add([body.entry]);
    (document.getElementById('text') as HTMLTextAreaElement).value = '';
  }

  const venue = room?.remoteParticipants.get(VENUE_IDENTITY);
  const camera = venue?.getPublication('camera')?.track;
  const microphone = venue?.getPublication('microphone')?.track;
  const blocked = (room?.playbackBlockedElements.length ?? 0) > 0;

  return (
    <main>
      <h1>Our wedding</h1>
      <p className="note">
        Watching as {names} ({household}). {status}
        {room?.state === 'reconnecting' && ' Reconnecting...'}
      </p>
      <section className="ceremony">
        {camera ? <Media track={camera} /> : <div className="waiting">{room ? 'The ceremony will start soon.' : ''}</div>}
        {microphone && <Media track={microphone} />}
        {/* Browsers start sound only after a tap. resumePlayback must run inside the click. */}
        {room && blocked && (
          <button className="play" id="play" onClick={() => room.resumePlayback().then(refresh)}>
            Tap to hear the ceremony
          </button>
        )}
      </section>
      <section className="guestbook">
        <h2>Guest book</h2>
        <ol id="entries">
          {entries.map((e) => (
            <li key={e.id}>
              {e.text}
              <div className="who">
                {e.names}, {e.household}
              </div>
            </li>
          ))}
        </ol>
        <form action={write}>
          <textarea id="text" name="text" rows={3} required maxLength={MAX_ENTRY} placeholder="A message for the couple" />
          <button id="sign">Sign the guest book</button>
        </form>
        {note && <p role="alert">{note}</p>}
      </section>
    </main>
  );
}

function parse(payload: string): Entry | null {
  try {
    const e = JSON.parse(payload) as Entry;
    return typeof e.id === 'string' && typeof e.text === 'string' ? e : null;
  } catch {
    return null;
  }
}

function message(err: unknown): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error)?.message ?? err);
}
