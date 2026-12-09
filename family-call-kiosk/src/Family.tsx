import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { familyApi, type FamilyCall as Call } from './api';
import { describe } from './describe';
import { FamilyCall } from './FamilyCall';

/** The family member's page: is the kiosk on, and a Call button. */
export function Family() {
  const [call, setCall] = useState<Call | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const getToken = useMemo(() => (call ? familyApi.tokenSource(call) : null), [call]);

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

  function onCall(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => setCall(await familyApi.start(String(form.get('passcode')), String(form.get('name')))));
  }

  function onCheck() {
    const passcode = (document.getElementById('passcode') as HTMLInputElement).value;
    void run(async () => {
      const r = await familyApi.online(passcode);
      setStatus(r.online ? 'The kiosk is on.' : r.lastSeen ? `The kiosk is off. Last seen ${new Date(r.lastSeen).toLocaleString()}.` : 'The kiosk has not been seen yet.');
    });
  }

  if (call && getToken) {
    return (
      <main>
        <RoomProvider
          getToken={getToken}
          onError={(err) => {
            setCall(null);
            setStatus(describe(err));
          }}
          onDisconnected={() => setCall(null)}
        >
          <FamilyCall call={call} onOver={setStatus} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Call the kiosk</h1>
      <form onSubmit={onCall}>
        <label>
          Family passcode <input id="passcode" name="passcode" type="password" required />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <button id="call" disabled={busy}>
          Call
        </button>
        <button id="check" type="button" disabled={busy} onClick={onCheck}>
          Is it on?
        </button>
      </form>
      <p role="status" id="status">
        {status}
      </p>
    </main>
  );
}
