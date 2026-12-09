'use client';

import { useCallback, useEffect, useState } from 'react';

import type { Case, Decision } from '@/lib/reports';
import { REASONS } from '@/lib/rules';

type Row = Case & { blockedUntil: number | null };

// The review page for staff: reports grouped by the reported person.
export default function Review() {
  const [cases, setCases] = useState<Row[] | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/cases');
    if (res.status === 403) return setSignedIn(false);
    setSignedIn(true);
    setCases((await res.json()).cases);
  }, []);
  useEffect(() => void load(), [load]);

  async function signIn(form: FormData) {
    const res = await fetch('/api/staff/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: form.get('passcode') }) });
    if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? 'Not signed in.');
    setNote('');
    await load();
  }

  async function decide(identity: string, decision: Decision, days?: number) {
    const res = await fetch('/api/cases/decide', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identity, decision, days }) });
    const body = await res.json().catch(() => ({}));
    setNote(res.ok ? `${decision} recorded.` : (body.error ?? 'Not recorded.'));
    await load();
  }

  if (!signedIn) {
    return (
      <main>
        <h1>Reports</h1>
        <form action={signIn} className="join">
          <label>
            Staff passcode <input id="passcode" name="passcode" type="password" required />
          </label>
          <button id="sign-in">Sign in</button>
        </form>
        {note && <p role="alert">{note}</p>}
      </main>
    );
  }
  return (
    <main>
      <h1>Reports</h1>
      <p role="status" id="review-status">
        {note} <button onClick={() => void load()}>Refresh</button>
      </p>
      {cases?.length === 0 && <p>No reports yet.</p>}
      {cases?.map((c) => (
        <section key={c.identity} className={`case ${c.status}`} data-identity={c.identity}>
          <h2>
            {c.name ?? c.identity} <small>{c.identity}</small> {c.status === 'open' ? '· open' : '· closed'}
            {c.blockedUntil && ` · banned until ${new Date(c.blockedUntil).toLocaleString()}`}
            {c.autoRemoved && ` · removed automatically from ${c.autoRemoved.room}`}
          </h2>
          <ul>
            {c.reports.map((r, i) => (
              // Comments are rendered as text: React escapes them.
              <li key={i}>
                {new Date(r.at).toLocaleString()} in {r.room}: <b>{REASONS[r.reason]}</b>
                {r.comment && ` "${r.comment}"`} <small>by {r.reporter}</small>
              </li>
            ))}
          </ul>
          {c.decisions.length > 0 && (
            <p className="history">
              Decisions: {c.decisions.map((d) => `${d.decision} (${new Date(d.at).toLocaleString()})`).join(', ')}
              {c.removals.length > 0 && ` · removal took effect: ${c.removals.map((r) => `${r.room} ${r.reason} ${new Date(r.at * 1000).toLocaleTimeString()}`).join(', ')}`}
            </p>
          )}
          <p className="actions">
            <button className="ban" onClick={() => void decide(c.identity, 'ban', 7)}>
              Ban for 7 days
            </button>{' '}
            <button className="warn" onClick={() => void decide(c.identity, 'warn')}>
              Warn
            </button>{' '}
            <button className="dismiss" onClick={() => void decide(c.identity, 'dismiss')}>
              Dismiss
            </button>
          </p>
        </section>
      ))}
    </main>
  );
}
