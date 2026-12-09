'use client';

// Booking: a parent picks a free 10-minute slot and gets the link of their meeting.
import { useEffect, useState, type FormEvent } from 'react';

import { fetchJson } from './fetch-json';
import { clock } from './meeting';

type Free = { id: string; start: number; end: number };

export default function Book() {
  const [slots, setSlots] = useState<Free[] | null>(null);
  const [slotId, setSlotId] = useState('');
  const [parentName, setParentName] = useState('');
  const [childName, setChildName] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  const load = () =>
    fetchJson<{ slots: Free[] }>('/api/slots')
      .then((a) => setSlots(a.slots))
      .catch((err: Error) => setError(err.message));
  useEffect(() => void load(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const { path } = await fetchJson<{ path: string }>('/api/bookings', { body: { slotId, parentName, childName } });
      setLink(`${location.origin}${path}`);
      setError('');
    } catch (err) {
      setError((err as Error).message);
      void load();
    }
  }

  if (link)
    return (
      <main>
        <h1>Booked</h1>
        <p>Open this link at the time of your slot. Keep it: it is the only way in.</p>
        <p>
          <a id="booking-link" href={link}>
            {link}
          </a>
        </p>
      </main>
    );
  return (
    <main>
      <h1>Parent-teacher meetings</h1>
      {slots === null ? (
        <p>Loading...</p>
      ) : slots.length === 0 ? (
        <p className="muted">No free slots. The teacher adds them at /teacher.</p>
      ) : (
        <form onSubmit={submit}>
          <label>
            Slot
            <select id="slot" value={slotId} onChange={(e) => setSlotId(e.target.value)} required>
              <option value="">Pick a time</option>
              {slots.map((s) => (
                <option key={s.id} value={s.id}>
                  {new Date(s.start).toLocaleDateString()} {clock(s.start)} to {clock(s.end)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Your name
            <input id="parent" value={parentName} onChange={(e) => setParentName(e.target.value)} maxLength={40} required />
          </label>
          <label>
            Your child's name
            <input id="child" value={childName} onChange={(e) => setChildName(e.target.value)} maxLength={40} required />
          </label>
          <button id="book">Book</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
