'use client';

// The coordinator: sign in, set up a call with three names, send the links, end the call.
import { useState, type FormEvent } from 'react';

import { fetchJson } from '../fetch-json';

type Created = { id: string; links: Record<'deaf' | 'hearing' | 'interpreter', string> };
const LABELS = { deaf: 'Deaf participant', hearing: 'Hearing participant', interpreter: 'Interpreter' } as const;

export default function Host() {
  const [signedIn, setSignedIn] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [names, setNames] = useState({ deaf: '', hearing: '', interpreter: '' });
  const [calls, setCalls] = useState<(Created & { ended?: boolean })[]>([]);
  const [error, setError] = useState('');

  const run = (fn: () => Promise<void>) => async (e?: FormEvent) => {
    e?.preventDefault();
    try {
      await fn();
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!signedIn)
    return (
      <main>
        <h1>Coordinator sign-in</h1>
        <form onSubmit={run(async () => (await fetchJson('/api/host/sign-in', { body: { passcode } }), setSignedIn(true)))}>
          <label>
            Passcode
            <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
          </label>
          <button id="sign-in">Sign in</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </main>
    );
  return (
    <main>
      <h1>New call</h1>
      <form onSubmit={run(async () => setCalls([await fetchJson<Created>('/api/calls', { body: names }), ...calls]))}>
        {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((role) => (
          <label key={role}>
            {LABELS[role]}
            <input id={`name-${role}`} value={names[role]} maxLength={40} required onChange={(e) => setNames({ ...names, [role]: e.target.value })} />
          </label>
        ))}
        <button id="create">Create the links</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {calls.map((c) => (
        <section key={c.id} className="links" data-call={c.id}>
          <h2>Call {c.id}</h2>
          {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((role) => (
            <p key={role}>
              {LABELS[role]}: <a className={`link-${role}`} href={c.links[role]}>{`${location.origin}${c.links[role]}`}</a>
            </p>
          ))}
          {c.ended ? (
            <p className="muted">Ended</p>
          ) : (
            <button className="end" onClick={run(async () => (await fetchJson(`/api/calls/${c.id}/end`, { method: 'POST' }), setCalls(calls.map((x) => (x.id === c.id ? { ...x, ended: true } : x)))))}>
              End the call
            </button>
          )}
        </section>
      ))}
    </main>
  );
}
