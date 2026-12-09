'use client';

// The host: sign in, put sessions on the calendar, add members and send them
// their links, end a membership, and open a session.
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { fetchJson } from '../fetch-json';

type Member = { id: string; name: string; active: boolean; path: string };
type Session = { id: string; title: string; start: number; minutes: number };

export default function Host() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState('60');
  const [name, setName] = useState('');

  const refresh = useCallback(async () => {
    try {
      setMembers((await fetchJson<{ members: Member[] }>('/api/host/members')).members);
      setSessions((await fetchJson<{ sessions: Session[] }>('/api/host/sessions')).sessions);
      setSignedIn(true);
    } catch (err) {
      if ((err as { status?: number }).status === 401) setSignedIn(false);
      else setError((err as Error).message);
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  const run = (fn: () => Promise<unknown>) => async (e?: FormEvent) => {
    e?.preventDefault();
    try {
      await fn();
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    await refresh();
  };

  if (signedIn === null) return <main>Loading...</main>;
  if (!signedIn) return <SignIn onDone={refresh} />;
  return (
    <main>
      <h1>Host</h1>
      {error && <p role="alert">{error}</p>}
      <h2>Sessions</h2>
      <form onSubmit={run(() => fetchJson('/api/host/sessions', { body: { title, start: new Date(start).toISOString(), minutes: Number(minutes) } }))}>
        <label>
          Title
          <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} />
        </label>
        <label>
          Starts
          <input id="start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label>
          Minutes
          <input id="minutes" type="number" min={10} max={240} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </label>
        <button id="add-session">Add to the calendar</button>
      </form>
      <ul>
        {sessions.map((s) => (
          <li key={s.id}>
            {s.title}, {new Date(s.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{' '}
            <Link className="open" href={`/host/s/${s.id}`}>
              Open
            </Link>
          </li>
        ))}
      </ul>
      <h2>Members</h2>
      <form onSubmit={run(() => fetchJson('/api/host/members', { body: { name } }))}>
        <label>
          Name
          <input id="member-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} />
        </label>
        <button id="add-member">Add a member</button>
      </form>
      <table>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} data-member={m.name}>
              <td>{m.name}</td>
              <td>
                <input readOnly className="link" value={typeof location === 'undefined' ? m.path : `${location.origin}${m.path}`} />
              </td>
              <td>
                {m.active ? (
                  <button className="end-membership" onClick={run(() => fetchJson(`/api/host/members/${m.id}/end`, { method: 'POST' }))}>
                    End membership
                  </button>
                ) : (
                  <span className="muted">ended</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await fetchJson('/api/host/sign-in', { body: { passcode } });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <main>
      <h1>Host sign-in</h1>
      <form onSubmit={submit}>
        <label>
          Passcode
          <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
