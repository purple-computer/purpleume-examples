import { createContext, useContext, useReducer, type ReactNode } from 'react';
import { useRoomEvent } from '@purpleume/react';

import { describeModeration, describeRoomStatus, describeTrackStatus } from './moderation';

export interface Entry {
  at: number;
  text: string;
  flagged: boolean;
}
export const KEEP = 100;
const reducer = (log: readonly Entry[], e: Entry) => [...log, e].slice(-KEEP);
const LogContext = createContext<readonly Entry[]>([]);

// Listens once for the whole call and keeps what moderation did, so the
// panel (or any component) can read it. Tiles read their own track's state.
export function ModerationLogProvider({ children }: { children: ReactNode }) {
  const [log, add] = useReducer(reducer, []);
  useRoomEvent('moderation', (e) => add({ at: Date.now(), text: describeModeration(e), flagged: e.state === 'flagged' }));
  useRoomEvent('trackModerationStatus', (e) => add({ at: Date.now(), text: describeTrackStatus(e), flagged: false }));
  useRoomEvent('moderationStatus', (e) => add({ at: Date.now(), text: describeRoomStatus(e), flagged: false }));
  return <LogContext.Provider value={log}>{children}</LogContext.Provider>;
}

export function ModerationLog() {
  const log = useContext(LogContext);
  return (
    <aside className="panel">
      <h2>Moderation during this call</h2>
      {log.length === 0 ? (
        <p className="empty">Nothing yet.</p>
      ) : (
        <ol className="log">
          {log.map((l, i) => (
            <li key={i} className={l.flagged ? 'flagged' : undefined}>
              <time>{new Date(l.at).toLocaleTimeString()}</time> {l.text}
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
