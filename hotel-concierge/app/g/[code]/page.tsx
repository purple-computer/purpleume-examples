'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { RoomProvider, useMessages } from '@purpleume/react';

import { Call, describe, tokenFrom } from '../../call';

type Status = { status: 'loading' | 'none' | 'waiting' | 'answered' | 'done' | 'inactive'; hotelRoom?: string; video?: boolean };

// The guest's page, opened from the QR code in the room: ask, wait, talk.
// The notes the concierge sends stay on the screen after the call.
export default function Guest() {
  const { code } = useParams<{ code: string }>();
  const base = `/api/guest/${encodeURIComponent(code)}`;
  const [me, setMe] = useState<Status>({ status: 'loading' });
  const [joined, setJoined] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch(`${base}/request`);
    const answer = await res.json().catch(() => ({}));
    if (res.status === 404) return setMe({ status: 'inactive' });
    if (res.ok) setMe(answer);
  }, [base]);

  // Ask every few seconds while not in the call.
  useEffect(() => {
    if (joined) return;
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [joined, refresh]);

  async function ask(video: boolean) {
    setNote('');
    const res = await fetch(`${base}/request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ video }) });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    await refresh();
  }

  async function forget() {
    await fetch(`${base}/request`, { method: 'DELETE' });
    setNote('');
    await refresh();
  }

  const room = me.hotelRoom ? `Room ${me.hotelRoom}` : '';
  return (
    <main>
      <h1>Concierge{room && <span className="muted"> - {room}</span>}</h1>
      {note && <p role="status">{note}</p>}
      {me.status === 'inactive' && <p id="inactive">This card is not active. Please call the front desk from the room phone.</p>}
      {me.status === 'none' && (
        <section aria-label="Call the concierge">
          <p>Our concierge can book a table, arrange a taxi or answer a question. You will see the concierge; they see you only in a video call.</p>
          <p className="controls">
            <button id="voice" className="big" onClick={() => void ask(false)}>
              Voice call
            </button>
            <button id="video" onClick={() => void ask(true)}>
              Video call
            </button>
          </p>
        </section>
      )}
      {me.status === 'waiting' && (
        <section aria-label="Waiting">
          <p id="waiting">The concierge will answer in a moment. Keep this page open.</p>
          <button onClick={() => void forget()}>Cancel</button>
        </section>
      )}
      {me.status === 'answered' && !joined && (
        <section aria-label="Answered">
          <p id="answered" className="turn">
            The concierge is ready for you.
          </p>
          {/* The tap also lets the phone play the concierge's voice. */}
          <button id="join" className="big" onClick={() => setJoined(true)}>
            Talk now
          </button>
        </section>
      )}
      {me.status === 'answered' && joined && (
        <RoomProvider
          getToken={tokenFrom(`${base}/token`)}
          options={{ messages: true }}
          onError={(err) => {
            setJoined(false);
            setNote(describe(err));
          }}
          onDisconnected={(reason) => {
            setJoined(false);
            if (reason === 'room_closed') setNote('The concierge ended the call. Thank you.');
            else if (reason !== 'client_initiated') setNote(`The call ended: ${reason}.`);
            void refresh();
          }}
        >
          <Call video={me.video === true} otherLabel="The concierge" onLeave={() => void forget()} />
          <NotesReceiver onNote={(text) => setNotes((n) => [...n, text])} />
        </RoomProvider>
      )}
      {me.status === 'done' && (
        <section aria-label="Finished">
          <p id="done">Your call has ended.</p>
          <button onClick={() => void forget()}>Call again</button>
        </section>
      )}
      {notes.length > 0 && (
        <section aria-label="Notes from the concierge" className="notes">
          <h2>From the concierge</h2>
          <ul id="notes">
            {notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

/** Hands each note the concierge sends (topic "notes") to the page once. */
function NotesReceiver({ onNote }: { onNote: (text: string) => void }) {
  const { messages } = useMessages('notes');
  const seen = useRef(new Set<number>());
  useEffect(() => {
    for (const m of messages) {
      if (seen.current.has(m.id)) continue;
      seen.current.add(m.id);
      // Only the concierge may send (the guest's token has no message grant).
      if (m.from?.identity === 'concierge') onNote(m.payload.slice(0, 500));
    }
  }, [messages, onNote]);
  return null;
}
