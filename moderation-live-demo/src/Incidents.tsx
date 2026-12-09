import { useState } from 'react';

import { incidents, type Demo, type Incident } from './session';

// What purpleUMe recorded for the demo room, from the REST API. The event
// log shows the same flags as they happen; this list stays after the page
// is closed.
export function Incidents({ demo }: { demo: Demo }) {
  const [list, setList] = useState<Incident[] | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setProblem('');
    try {
      setList(await incidents(demo));
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>Incidents of this room</h2>
      <button id="incidents-load" onClick={() => void load()} disabled={busy}>
        {list ? 'Refresh' : 'Load'}
      </button>
      {problem && <p role="alert">{problem}</p>}
      {list && (
        <p id="incidents-count" className="note">
          {list.length === 0 ? 'No incidents yet.' : `${list.length} most recent:`}
        </p>
      )}
      {list && list.length > 0 && (
        <table className="incidents">
          <thead>
            <tr>
              <th>Time</th>
              <th>Who</th>
              <th>Category</th>
              <th>Score</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td>{new Date(i.at).toLocaleTimeString()}</td>
                <td>
                  {i.identity ?? '-'} {i.source ? `(${i.source})` : ''}
                </td>
                <td>{i.category}</td>
                <td>{i.score.toFixed(2)}</td>
                <td>{i.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
