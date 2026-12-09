import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { describe } from './describe';
import { Incidents } from './Incidents';
import { Sender } from './Sender';
import { start, tokenSource, type Demo } from './session';
import { Settings } from './Settings';
import { Viewer } from './Viewer';

const OPTIONS = { adaptiveStream: true };

// One panel in its own room connection. Mounting the provider joins the
// room; unmounting it leaves.
function Panel({ demo, which, title, children }: { demo: Demo; which: 'sender' | 'viewer'; title: string; children: ReactNode }) {
  const getToken = useMemo(() => tokenSource(demo, which), [demo, which]);
  const [ended, setEnded] = useState('');
  return (
    <section className="panel" id={which}>
      <h2>{title}</h2>
      {ended ? (
        <p role="status">{ended}</p>
      ) : (
        <RoomProvider getToken={getToken} options={OPTIONS} onError={(err) => setEnded(describe(err))} onDisconnected={(reason) => setEnded(`Left the room: ${reason}`)}>
          {children}
        </RoomProvider>
      )}
    </section>
  );
}

export function App() {
  const [demo, setDemo] = useState<Demo | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const room = useMemo(() => `demo-${Math.random().toString(36).slice(2, 8)}`, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setStatus('');
    try {
      setDemo(await start(String(form.get('room')), String(form.get('passcode'))));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (demo) {
    return (
      <main>
        <p className="controls">
          <strong>Room {demo.room}</strong>
          <button onClick={() => setDemo(null)}>Leave</button>
        </p>
        <div className="demo">
          <Panel demo={demo} which="sender" title="Sender">
            <Sender />
          </Panel>
          <Panel demo={demo} which="viewer" title="Viewer">
            <Viewer />
            <RoomAudio />
          </Panel>
          <Settings demo={demo} />
          <Incidents demo={demo} />
        </div>
      </main>
    );
  }

  return (
    <main>
      <h1>Video moderation, live</h1>
      <p>Your camera goes into a demo room with moderation on, and a second connection watches it as another person would. Every moderation event appears in the log.</p>
      <form onSubmit={onSubmit}>
        <label>
          Room <input name="room" required defaultValue={room} />
        </label>
        <label>
          Demo passcode <input name="passcode" type="password" required autoComplete="current-password" />
        </label>
        <button disabled={busy}>Start</button>
      </form>
      <p role="status">{status}</p>
    </main>
  );
}
