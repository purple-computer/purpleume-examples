import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Agent } from './Agent';
import { Customer } from './Customer';
import { describe } from './describe';
import { joinWithCode, openSession, tokenSource, type Session } from './session';

// messages: the pointer. adaptiveStream: the screen is received at the size it is shown.
const OPTIONS = { messages: true, adaptiveStream: true };

function useAgentMode() {
  const [agent, setAgent] = useState(() => location.hash === '#agent');
  useEffect(() => {
    const on = () => setAgent(location.hash === '#agent');
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return agent;
}

export function App() {
  const agentMode = useAgentMode();
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (k: string) => String(form.get(k) ?? '');
    setBusy(true);
    setStatus('');
    try {
      setSession(agentMode ? await openSession(get('passcode'), get('ticket'), get('name')) : await joinWithCode(get('code'), get('name')));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (session && getToken) {
    return (
      <main>
        {/* Mounting the provider joins the room; unmounting it leaves. */}
        <RoomProvider
          getToken={getToken}
          options={OPTIONS}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(leftText(reason));
          }}
        >
          {session.role === 'agent' ? <Agent session={session} /> : <Customer session={session} />}
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      {agentMode ? (
        <>
          <h1>Support console</h1>
          <form onSubmit={onSubmit}>
            <label>
              Ticket <input name="ticket" required maxLength={32} placeholder="T-1042" />
            </label>
            <label>
              Your name <input name="name" required maxLength={40} />
            </label>
            <label>
              Agent passcode <input name="passcode" type="password" required autoComplete="current-password" />
            </label>
            <button disabled={busy}>Open a session</button>
          </form>
          <p className="note">
            <a href="#">Customer page</a>
          </p>
        </>
      ) : (
        <>
          <h1>Get help with your screen</h1>
          <p>Type the six-digit code the support agent read to you. You choose what to share, and you can stop at any moment.</p>
          <form onSubmit={onSubmit}>
            <label>
              Code <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} />
            </label>
            <label>
              Your name <input name="name" required maxLength={40} />
            </label>
            <button disabled={busy}>Start</button>
          </form>
          <p className="note">
            <a href="#agent">Support agents</a>
          </p>
        </>
      )}
      <p role="status" id="form-status">
        {status}
      </p>
    </main>
  );
}

/** What the page says after leaving. */
export function leftText(reason: string): string {
  if (reason === 'client_initiated') return 'The session has ended.';
  if (reason === 'room_closed') return 'The agent ended the session.';
  return `The session has ended (${reason}).`;
}
