import { useEffect, useState } from 'react';

import { ACTIONS, currentAction, settings, type Action, type Demo, type Settings as SettingsView } from './session';

// The project's action for every category. The switch changes the whole
// project, so the demo belongs on a project of its own.
export function Settings({ demo }: { demo: Demo }) {
  const [now, setNow] = useState<SettingsView | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    settings(demo).then(setNow, (err: Error) => setProblem(err.message));
  }, [demo]);

  async function choose(action: Action) {
    setBusy(true);
    setProblem('');
    try {
      setNow(await settings(demo, action));
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const action = currentAction(now);
  return (
    <section className="panel">
      <h2>When a frame is flagged</h2>
      <p className="controls" role="group" aria-label="Moderation action">
        {ACTIONS.map((a) => (
          <button key={a} id={`action-${a}`} aria-pressed={action === a} disabled={busy || !now} onClick={() => void choose(a)}>
            {a}
          </button>
        ))}
      </p>
      <p id="settings" className="note">
        {now
          ? `${now.enabled ? 'On by default' : 'Off by default (on for this demo through the token)'}; sexual ${now.actions.sexual}, violence ${now.actions.violence}, dangerous ${now.actions.dangerous}; fail mode ${now.failMode}`
          : 'Loading...'}
      </p>
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}
