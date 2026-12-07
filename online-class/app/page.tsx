'use client';

import { useEffect, useState } from 'react';

import { post } from './media';
import { Student } from './student';
import { Teacher } from './teacher';

type View = { kind: 'loading' } | { kind: 'home' } | { kind: 'teacher'; code: string } | { kind: 'student'; name: string };

export default function Home() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [note, setNote] = useState('');

  // After a reload, go back into the class the cookie belongs to.
  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/me');
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.role === 'teacher') return setView({ kind: 'teacher', code: body.code });
      if (res.ok && body.role === 'student') return setView({ kind: 'student', name: body.name });
      if (body.ended) setNote('The class has ended.');
      setView({ kind: 'home' });
    })();
  }, []);

  const back = (why: string) => {
    setNote(why);
    setView({ kind: 'home' });
  };

  return (
    <main>
      <h1>Online class</h1>
      {view.kind === 'teacher' && <Teacher code={view.code} onEnded={back} />}
      {view.kind === 'student' && <Student name={view.name} onLeft={back} />}
      {view.kind === 'home' && (
        <SignIn
          note={note}
          onTeacher={(code) => setView({ kind: 'teacher', code })}
          onStudent={(name) => setView({ kind: 'student', name })}
          onError={setNote}
        />
      )}
    </main>
  );
}

function SignIn({
  note,
  onTeacher,
  onStudent,
  onError,
}: {
  note: string;
  onTeacher: (code: string) => void;
  onStudent: (name: string) => void;
  onError: (why: string) => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);

  // A link from the teacher, /?code=K7MQ2D, fills in the code.
  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.search).get('code');
    if (fromLink) setCode(fromLink.toUpperCase());
  }, []);

  async function submit(path: string, body: unknown, done: (answer: Record<string, string>) => void): Promise<void> {
    setBusy(true);
    try {
      const res = await post(path, body);
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) return onError(answer.error ?? `The server answered ${res.status}.`);
      done(answer);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {note && <p className="note" role="status">{note}</p>}
      <div className="forms">
        <form
          aria-label="Join as a student"
          onSubmit={(e) => {
            e.preventDefault();
            void submit('/api/join', { code, name }, () => onStudent(name.trim()));
          }}
        >
          <h2>Join a class</h2>
          <label>
            Class code <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} autoComplete="off" required />
          </label>
          <label>
            Your name <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
          </label>
          <button disabled={busy}>Join</button>
        </form>

        {/* Stands in for your sign-in: replace it with your own accounts. */}
        <form
          aria-label="Start a class as the teacher"
          onSubmit={(e) => {
            e.preventDefault();
            void submit('/api/teacher', { passcode }, (answer) => onTeacher(answer.code));
          }}
        >
          <h2>Teach a class</h2>
          <label>
            Teacher passcode <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
          </label>
          <button disabled={busy}>Start a class</button>
        </form>
      </div>
    </>
  );
}
