'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

const LAWYERS = [
  { id: 'okafor', name: 'Adaeze Okafor', areas: ['Employment', 'Contracts'] },
  { id: 'lindqvist', name: 'Maja Lindqvist', areas: ['Family', 'Real estate'] },
  { id: 'reyes', name: 'Tomas Reyes', areas: ['Contracts', 'Real estate'] },
];
const AREAS = [...new Set(LAWYERS.flatMap((l) => l.areas))];

type Mine = { id: string; lawyer: string; area: string; start: number; end: number; status: string };

// The client's page: book a consultation, and see your appointments.
export default function Client() {
  const [me, setMe] = useState<{ name: string } | null | undefined>(undefined);
  const [mine, setMine] = useState<Mine[]>([]);

  const refresh = useCallback(async () => {
    const res = await fetch('/api/appointments');
    if (!res.ok) return;
    const data = await res.json();
    setMe(data.me);
    setMine(data.appointments);
  }, []);
  // The status changes when the firm reviews the request.
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  if (me === undefined) return <main>Loading...</main>;
  if (me === null) return <SignIn onDone={refresh} />;
  return (
    <main>
      <h1>Book a consultation</h1>
      <p className="muted">Signed in as {me.name}.</p>
      <Booking onBooked={refresh} />
      <h2>Your appointments</h2>
      <ul id="mine">
        {mine.map((a) => (
          <li key={a.id} data-status={a.status}>
            {new Date(a.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, {a.area} with {a.lawyer}: <b>{a.status}</b>{' '}
            {a.status === 'confirmed' && <Link href={`/a/${a.id}`}>Open the appointment</Link>}
          </li>
        ))}
      </ul>
    </main>
  );
}

function Booking({ onBooked }: { onBooked: () => Promise<void> }) {
  const [area, setArea] = useState(AREAS[0]);
  const lawyers = LAWYERS.filter((l) => l.areas.includes(area));
  const [lawyer, setLawyer] = useState(lawyers[0].id);
  const [slots, setSlots] = useState<number[]>([]);
  const [start, setStart] = useState('');
  const [matter, setMatter] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!lawyers.some((l) => l.id === lawyer)) setLawyer(lawyers[0].id);
  }, [area, lawyer, lawyers]);
  useEffect(() => {
    void fetch(`/api/slots?lawyer=${lawyer}`)
      .then((r) => r.json())
      .then((d: { slots: number[] }) => {
        setSlots(d.slots);
        setStart(String(d.slots[0] ?? ''));
      });
  }, [lawyer]);

  return (
    <form
      aria-label="Booking"
      onSubmit={async (e) => {
        e.preventDefault();
        setNote('');
        const res = await fetch('/api/appointments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ area, lawyer, start: Number(start), matter }) });
        const answer = await res.json().catch(() => ({}));
        if (!res.ok) return setNote(answer.error ?? `The server answered ${res.status}.`);
        setMatter('');
        setNote('Thank you. The firm reviews your request and confirms it here.');
        await onBooked();
      }}
    >
      <label>
        Practice area{' '}
        <select id="area" value={area} onChange={(e) => setArea(e.target.value)}>
          {AREAS.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <label>
        Lawyer{' '}
        <select id="lawyer" value={lawyer} onChange={(e) => setLawyer(e.target.value)}>
          {lawyers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Time (30 minutes){' '}
        <select id="slot" value={start} onChange={(e) => setStart(e.target.value)}>
          {slots.map((s) => (
            <option key={s} value={s}>
              {new Date(s).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </option>
          ))}
        </select>
      </label>
      <label>
        Your matter, in a few lines
        <textarea id="matter" value={matter} onChange={(e) => setMatter(e.target.value)} maxLength={2000} required />
      </label>
      <button id="book">Request the appointment</button>
      {note && <p role="status">{note}</p>}
    </form>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Book a consultation</h1>
      {/* Stands in for your client accounts. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/client', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        </label>
        <button id="sign-in">Continue</button>
        {note && <p role="alert">{note}</p>}
      </form>
      <p className="muted">
        Staff: <Link href="/firm">firm sign-in</Link>
      </p>
    </main>
  );
}
