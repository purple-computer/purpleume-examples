import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { describe } from './describe';
import { Party } from './Party';
import { inviteFromHash, join, startParty, tokenSource, type Session } from './session';

export function App() {
  const [invite, setInvite] = useState(() => inviteFromHash(location.hash));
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

  function onStart(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => {
      const made = await startParty(String(form.get('passcode')), String(form.get('video')));
      history.replaceState(null, '', `#invite=${made}`);
      setInvite(made);
    });
  }

  function onJoin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => setSession(await join(invite!, String(form.get('name')))));
  }

  if (session && getToken) {
    return (
      <main>
        {/* Mounting the provider joins the party's room; unmounting it leaves. */}
        <RoomProvider
          getToken={getToken}
          // Small tiles get a small layer of each camera (adaptive stream).
          options={{ messages: true, adaptiveStream: true }}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(`Left the party: ${reason}`);
          }}
        >
          <Party session={session} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  if (!invite) {
    return (
      <main>
        <h1>Watch party</h1>
        <form onSubmit={onStart}>
          <label>
            Host passcode <input id="passcode" name="passcode" type="password" required />
          </label>
          <label className="wide">
            Video URL <input id="video" name="video" type="url" required placeholder="https://.../film.mp4" />
          </label>
          <button id="start" disabled={busy}>Start a party</button>
        </form>
        <p role="status" id="status">{status}</p>
      </main>
    );
  }

  const link = `${location.origin}${location.pathname}#invite=${invite}`;
  return (
    <main>
      <h1>Watch party</h1>
      <p>
        Invite link: <input id="invite-link" className="wide" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />{' '}
        <button type="button" onClick={() => void navigator.clipboard?.writeText(link)}>Copy</button>
      </p>
      <form onSubmit={onJoin}>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <button id="join" disabled={busy}>Join the party</button>
      </form>
      <p role="status" id="status">{status}</p>
    </main>
  );
}
