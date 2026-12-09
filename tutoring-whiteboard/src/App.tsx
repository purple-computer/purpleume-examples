import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { describe } from './describe';
import { Lesson } from './Lesson';
import { join, linkFromHash, openLesson, pageLink, tokenSource, type Session } from './session';

export function App() {
  const [link, setLink] = useState(() => linkFromHash(location.hash));
  const [studentLink, setStudentLink] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    try {
      await work();
    } catch (err) {
      setStatus(describe(err as Error));
    } finally {
      setBusy(false);
    }
  }

  function onOpen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => {
      const links = await openLesson(String(form.get('passcode')));
      history.replaceState(null, '', `#lesson=${links.tutor}`);
      setStudentLink(pageLink(links.student));
      setLink(links.tutor);
    });
  }

  function onJoin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => setSession(await join(link!, String(form.get('name')))));
  }

  if (session && getToken) {
    return (
      <main>
        {/* Mounting the provider joins the lesson's room; unmounting it leaves. */}
        <RoomProvider
          getToken={getToken}
          options={{ messages: true }}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(`Left the lesson: ${reason}`);
          }}
        >
          <Lesson session={session} studentLink={studentLink} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  if (!link) {
    return (
      <main>
        <h1>Tutoring whiteboard</h1>
        <form onSubmit={onOpen}>
          <label>
            Tutor passcode <input id="passcode" name="passcode" type="password" required />
          </label>
          <button id="open" disabled={busy}>Open a lesson</button>
        </form>
        <p role="status" id="status">{status}</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Tutoring whiteboard</h1>
      {studentLink && (
        <p>
          Send this link to the student: <input id="student-link" className="wide" readOnly value={studentLink} onFocus={(e) => e.currentTarget.select()} />
        </p>
      )}
      <form onSubmit={onJoin}>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <button id="join" disabled={busy}>Join the lesson</button>
      </form>
      <p role="status" id="status">{status}</p>
    </main>
  );
}
