'use client';

import { useEffect, useState } from 'react';

import type { Booth, Role } from '@/lib/program';

type HallState = { stage: number; booths: (Booth & { inside: number })[] };
type Visits = { id: string; sponsor: string; visits: number; unique: number }[];

/** The expo hall: every booth with how many people are inside right now. */
export function Hall({ role, onEnter }: { role: Role; onEnter: (booth: Booth) => void }) {
  const [hall, setHall] = useState<HallState | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stop = false;
    async function load() {
      const res = await fetch('/api/hall');
      const body = await res.json().catch(() => ({}));
      if (stop) return;
      if (res.ok) setHall(body);
      else setError(body.error ?? `The server answered ${res.status}.`);
    }
    void load();
    const timer = setInterval(load, 10_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <section aria-label="Expo hall">
      <h2>Expo hall</h2>
      {error && <p role="alert">{error}</p>}
      {hall && <p className="note">{hall.stage} on the main stage right now.</p>}
      <ul className="booths" id="booths">
        {(hall?.booths ?? []).map((b) => (
          <li key={b.id} data-booth={b.id}>
            <b>{b.sponsor}</b> <span className="note">{b.pitch}</span>
            <br />
            <span className="inside">{b.inside} inside</span> <button onClick={() => onEnter(b)}>Join booth</button>
          </li>
        ))}
      </ul>
      {role !== 'attendee' && <VisitCounts />}
    </section>
  );
}

function VisitCounts() {
  const [rows, setRows] = useState<Visits | null>(null);
  async function load() {
    const res = await fetch('/api/visits');
    if (res.ok) setRows((await res.json()).booths);
  }
  return (
    <details onToggle={(e) => (e.currentTarget.open ? void load() : undefined)}>
      <summary>Booth visits (from webhooks)</summary>
      {rows && (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              {r.sponsor}: {r.visits} visits, {r.unique} people
            </li>
          ))}
        </ul>
      )}
      {rows && rows.every((r) => r.visits === 0) && <p>Nothing yet. Set up the webhook endpoint (see the README).</p>}
    </details>
  );
}
