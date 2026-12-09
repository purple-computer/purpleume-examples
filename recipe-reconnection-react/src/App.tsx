import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { addLine, endScreen, type LogLine } from './connection';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogLine[]>([]);
  const onLog = useCallback((text: string) => setLog((l) => addLine(l, text)), []);
  // The first token once, then a fresh one for the same seat: on a reconnect
  // after the two minutes, and on Rejoin.
  const getToken = useMemo(() => (session ? tokenSource(session, () => onLog('getToken: fetched a fresh token for the same identity')) : null), [session, onLog]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      setSession(await join(String(form.get('room')), String(form.get('name'))));
      setEnded(null);
      setLog([]);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (session && getToken && ended === null) {
    return (
      <main>
        {/* A new key joins again after the room has ended (Rejoin). */}
        <RoomProvider
          key={round}
          getToken={getToken}
          // The defaults, written out to show where to tune them. maxAttempts
          // is left unset: the SDK then keeps trying until about two minutes
          // after the drop, and a longer outage still comes back.
          options={{ reconnect: { initialDelayMs: 300, maxDelayMs: 5000 } }}
          onError={(err) => {
            onLog(`could not join: ${describe(err)}`);
            setEnded('unknown');
          }}
          onDisconnected={(reason) => {
            onLog(`disconnected: ${reason}`);
            setEnded(reason);
          }}
        >
          <Call session={session} log={log} onLog={onLog} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  if (session && ended !== null) {
    const end = endScreen(ended);
    return (
      <main>
        <h1>{end.title}</h1>
        {end.detail && <p>{end.detail}</p>}
        <p className="controls">
          {end.rejoin && (
            <button
              onClick={() => {
                setEnded(null);
                setRound((r) => r + 1);
              }}
            >
              Rejoin
            </button>
          )}
          <button onClick={() => setSession(null)}>Back to the start</button>
          {end.networkTest && <a href="https://purpleume.com/network-test/">Run the network test</a>}
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>Reconnection</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input name="room" required defaultValue="reconnect-demo" />
        </label>
        <label>
          Your name <input name="name" required maxLength={40} />
        </label>
        <button disabled={busy}>Join</button>
      </form>
      <p role="status">{status}</p>
    </main>
  );
}
