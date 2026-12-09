'use client';

import { useEffect, useRef, useState } from 'react';

import type { Notes } from '@/lib/store';

import { saveNotes } from './actions';

type Field = 'private' | 'summary';

/**
 * The coach's notes, saved a second after each pause in typing and when a
 * field loses focus. The private
 * notes stay with the coach; the summary is shown on the client's booking
 * page once the session has ended.
 */
export function NotesPanel({ bookingId, initial }: { bookingId: string; initial: Notes }) {
  const [values, setValues] = useState({ private: initial.private, summary: initial.summary });
  // The time is written after the first render: the server's time zone is not the browser's.
  const [status, setStatus] = useState('');
  const timers = useRef<Partial<Record<Field, ReturnType<typeof setTimeout>>>>({});
  const latest = useRef(values);

  function save(field: Field): void {
    clearTimeout(timers.current[field]);
    timers.current[field] = undefined;
    setStatus('Saving...');
    saveNotes(bookingId, { [field]: latest.current[field] })
      .then((r) => setStatus(r.ok ? `Saved ${clock(r.savedAt)}.` : `Not saved: ${r.error}`))
      .catch(() => setStatus('Not saved: the server did not answer. Keep typing to try again.'));
  }

  function change(field: Field, value: string): void {
    latest.current = { ...latest.current, [field]: value };
    setValues(latest.current);
    setStatus('Editing...');
    clearTimeout(timers.current[field]);
    timers.current[field] = setTimeout(() => save(field), 1000);
  }

  /** Leaving the field saves at once what is still waiting. */
  function flush(field: Field): void {
    if (timers.current[field]) save(field);
  }

  useEffect(() => {
    if (initial.updatedAt) setStatus(`Saved ${clock(initial.updatedAt)}.`);
  }, [initial.updatedAt]);

  useEffect(() => {
    const pending = timers.current;
    return () => Object.values(pending).forEach((t) => clearTimeout(t));
  }, []);

  return (
    <section className="notes">
      <h2>Notes</h2>
      <label>
        Private notes, only for you
        <textarea value={values.private} onChange={(e) => change('private', e.target.value)} onBlur={() => flush('private')} maxLength={10_000} name="private" />
      </label>
      <label>
        Summary for the client, shown on their page after the session
        <textarea value={values.summary} onChange={(e) => change('summary', e.target.value)} onBlur={() => flush('summary')} maxLength={10_000} name="summary" />
      </label>
      <p className="note" role="status" id="notes-status">
        {status}
      </p>
    </section>
  );
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
