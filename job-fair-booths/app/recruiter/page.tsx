'use client';

import { useCallback, useEffect, useState } from 'react';
import { RoomProvider } from '@purpleume/react';

import { Call, describe, tokenFrom } from '../call';

type Talk = { id: string; candidateName: string; candidateField: string; recruiterName: string; startedAt: number; endsAt: number; endedAt?: number; notes: string };
type Console = {
  booth: { id: string; company: string; minutes: number };
  me: string;
  line: { name: string; field: string; inTalk: boolean }[];
  talk: Talk | null;
  finished: Talk[];
};

const BOOTHS = [
  { id: 'northwind', company: 'Northwind Robotics' },
  { id: 'lumen', company: 'Lumen Health Data' },
  { id: 'harbor', company: 'Harbor Logistics' },
  { id: 'aster', company: 'Aster Energy' },
];

// The recruiter's console: the booth's line, Call next, the talk with its
// time limit, the notes, and the talks so far.
export default function Recruiter() {
  const [data, setData] = useState<Console | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/recruiter');
    if (res.status === 403) return setSignedIn(false);
    if (res.ok) {
      setSignedIn(true);
      setData(await res.json());
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [refresh]);

  async function act(path: string) {
    setNote('');
    const res = await fetch(path, { method: 'POST' });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    await refresh();
  }

  if (signedIn === false) return <SignIn onDone={refresh} />;
  if (!data) return <main>Loading...</main>;
  return (
    <main className="wide">
      <h1>
        {data.booth.company} <span className="muted">- {data.me}</span>
      </h1>
      <div className="columns">
        <section aria-label="Talk">
          {data.talk ? (
            <>
              <h2 id="current">
                {data.talk.candidateName} <span className="muted">({data.talk.candidateField})</span>
              </h2>
              <RoomProvider key={data.talk.id} getToken={tokenFrom('/api/recruiter/token')} onError={(err) => setNote(describe(err))}>
                <Call otherLabel="The candidate" endsAt={data.talk.endsAt} />
              </RoomProvider>
              <Notes key={`notes-${data.talk.id}`} talk={data.talk} />
            </>
          ) : (
            <p className="muted">No talk. Press Call next for the first candidate in line.</p>
          )}
          <p className="controls">
            <button id="next" onClick={() => void act('/api/recruiter/next')} disabled={Boolean(data.talk)}>
              Call next
            </button>
            <button id="end" onClick={() => void act('/api/recruiter/end')} disabled={!data.talk}>
              End talk
            </button>
          </p>
          {note && <p role="alert">{note}</p>}
        </section>
        <aside>
          <h2>In line ({data.line.length})</h2>
          <ol id="line">
            {data.line.map((c, i) => (
              <li key={i} className={c.inTalk ? 'muted' : ''}>
                <b>{c.name}</b>, {c.field}
                {c.inTalk && ' (talking at another booth)'}
              </li>
            ))}
          </ol>
          <h2>Talks so far</h2>
          <ul id="finished">
            {data.finished.map((t) => (
              <li key={t.id}>
                {t.candidateName} with {t.recruiterName}, {Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60_000)} min
                {t.notes && <span className="muted">: {t.notes}</span>}
              </li>
            ))}
          </ul>
          <p>
            <a href="/api/recruiter/export">Download the talks with notes (CSV)</a>
          </p>
        </aside>
      </div>
    </main>
  );
}

/** Notes on the talk, saved with it for the company. */
function Notes({ talk }: { talk: Talk }) {
  const [text, setText] = useState(talk.notes);
  const [saved, setSaved] = useState('');
  async function save() {
    const res = await fetch('/api/recruiter/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ talk: talk.id, notes: text }) });
    setSaved(res.ok ? 'Saved.' : 'Not saved.');
  }
  return (
    <section aria-label="Notes">
      <label>
        Notes on {talk.candidateName}
        <textarea id="notes" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} maxLength={4000} />
      </label>
      <button id="save-notes" onClick={() => void save()}>
        Save notes
      </button>{' '}
      <span className="muted">{saved}</span>
    </section>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [name, setName] = useState('');
  const [booth, setBooth] = useState(BOOTHS[0].id);
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Recruiter sign-in</h1>
      {/* Stands in for your recruiters' accounts. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/recruiter/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode, name, booth }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
        </label>
        <label>
          Booth{' '}
          <select id="booth" value={booth} onChange={(e) => setBooth(e.target.value)}>
            {BOOTHS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.company}
              </option>
            ))}
          </select>
        </label>
        <label>
          Recruiter passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
        {note && <p role="alert">{note}</p>}
      </form>
    </main>
  );
}
