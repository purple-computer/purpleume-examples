import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { describe } from './describe';
import { changeRole, join, tokenSource, type Role, type Session } from './session';
import { Stage } from './Stage';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  // A new value for every join, so a role change mounts a new provider.
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const role = form.get('role') === 'host' ? 'host' : 'audience';
      setSession(await join(String(form.get('channel')), String(form.get('name')), role, String(form.get('passcode') ?? '') || undefined));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // purpleume:excerpt start
  // Was: await client.setClientRole('host'); await client.publish([mic, cam]);
  // and for the way back: await client.unpublish(); await client.setClientRole('audience').
  // The grants are in the token, so the server decides: it checks the
  // passcode, signs a token for the same uid with the other role, and the
  // provider below joins again with it (its key changes). The old connection
  // closes; the uid and the channel stay the same.
  async function switchRole(role: Role, passcode?: string) {
    if (!session) return;
    try {
      setSession(await changeRole(session, role, passcode ?? session.passcode));
    } catch (err) {
      setStatus((err as Error).message);
      throw err;
    }
  }

  if (session && getToken) {
    return (
      <main>
        <RoomProvider
          key={`${session.identity}:${session.role}:${session.firstToken}`}
          getToken={getToken}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(`Left the channel: ${reason}`);
          }}
        >
          <Stage session={session} onSwitchRole={switchRole} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }
  // purpleume:excerpt end

  return (
    <main>
      <h1>Live stream (moved from Agora)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Channel <input id="channel" name="channel" required maxLength={64} defaultValue="Friday Live" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Role
          <select id="role" name="role" defaultValue="audience">
            <option value="audience">Audience</option>
            <option value="host">Host</option>
          </select>
        </label>
        <label>
          Host passcode <input id="passcode" name="passcode" type="password" autoComplete="off" />
        </label>
        <button id="join" disabled={busy}>
          Join
        </button>
      </form>
      <p id="status" role="status">
        {status}
      </p>
    </main>
  );
}
