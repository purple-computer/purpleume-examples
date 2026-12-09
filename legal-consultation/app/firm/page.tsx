'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

type Row = { id: string; lawyer: string; mine: boolean; area: string; start: number; end: number; clientName: string; matter: string; status: string };
type Today = Row & { window: string; present: { client: boolean; lawyer: boolean; others: number } };
type Board = { me: string; pending: Row[]; today: Today[] };

const LAWYERS = [
  { id: 'okafor', name: 'Adaeze Okafor' },
  { id: 'lindqvist', name: 'Maja Lindqvist' },
  { id: 'reyes', name: 'Tomas Reyes' },
];
const time = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

// The firm's page: requests to review, and the coming appointments with who
// has joined each room.
export default function Firm() {
  const [board, setBoard] = useState<Board | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/firm/today');
    if (res.status === 403) return setSignedIn(false);
    if (res.ok) {
      setSignedIn(true);
      setBoard(await res.json());
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  async function review(id: string, decision: 'confirm' | 'decline') {
    setNote('');
    const res = await fetch('/api/firm/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, decision }) });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    await refresh();
  }

  if (signedIn === false) return <SignIn onDone={refresh} />;
  if (!board) return <main>Loading...</main>;
  return (
    <main className="wide">
      <h1>
        Consultations <span className="muted">- {board.me}</span>
      </h1>
      {note && <p role="alert">{note}</p>}
      <h2>To review</h2>
      {/* Run your conflict check before confirming. */}
      <table id="pending">
        <tbody>
          {board.pending.map((a) => (
            <tr key={a.id}>
              <td>{time(a.start)}</td>
              <td>
                {a.area}, {a.lawyer}
              </td>
              <td>
                <b>{a.clientName}</b>: {a.matter}
              </td>
              <td>
                <button className="confirm" onClick={() => void review(a.id, 'confirm')}>
                  Confirm
                </button>{' '}
                <button onClick={() => void review(a.id, 'decline')}>Decline</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Next 24 hours</h2>
      <table id="today">
        <tbody>
          {board.today.map((a) => (
            <tr key={a.id} data-id={a.id}>
              <td>{time(a.start)}</td>
              <td>
                {a.area}, {a.lawyer}
              </td>
              <td>{a.clientName}</td>
              <td className="presence">
                {a.window !== 'open' ? 'room not open yet' : `client ${a.present.client ? 'joined' : 'not joined'}, lawyer ${a.present.lawyer ? 'joined' : 'not joined'}`}
                {a.present.others > 0 && <b> - {a.present.others} other participant(s)!</b>}
              </td>
              <td>{a.mine && <Link href={`/a/${a.id}`}>Open</Link>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [lawyer, setLawyer] = useState(LAWYERS[0].id);
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Firm sign-in</h1>
      {/* Stands in for your staff accounts. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/firm/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode, lawyer }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          You are{' '}
          <select id="lawyer" value={lawyer} onChange={(e) => setLawyer(e.target.value)}>
            {LAWYERS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Firm passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
        {note && <p role="alert">{note}</p>}
      </form>
    </main>
  );
}
