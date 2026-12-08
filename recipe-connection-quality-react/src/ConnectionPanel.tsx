import { useEffect, useReducer, useRef } from 'react';
import { useParticipants, useRoomEvent, useRoomStats } from '@purpleume/react';

import { useReports } from './QualityProvider';
import { logReducer } from './quality';

const fmt = (n: number | null, unit: string, scale = 1) => (n === null ? '-' : `${Math.round(n * scale)} ${unit}`);

// Everyone's quality, your own numbers, and what changed during the call.
export function ConnectionPanel() {
  const participants = useParticipants();
  const reports = useReports();
  // A summary of your own connection every 2 seconds, from room.getStats().
  const stats = useRoomStats(2000);
  const [log, add] = useReducer(logReducer, []);
  const now = () => Date.now();
  const nameOf = (identity: string) => participants.find((p) => p.identity === identity)?.name ?? identity;

  // Your own quality, measured by the SDK.
  useRoomEvent('connectionQuality', (e) => add({ at: now(), text: `You: ${e.quality}` }));
  useRoomEvent('reconnecting', (e) => add({ at: now(), text: `You: reconnecting (attempt ${e.attempt})` }));
  useRoomEvent('reconnected', (e) => add({ at: now(), text: `You: back${e.resumed ? '' : ', joined again'}` }));
  useRoomEvent('participantLeft', (e) =>
    add({ at: now(), text: `${e.participant.name ?? e.participant.identity} left${e.reason ? ` (${e.reason})` : ''}` }),
  );
  // The others' quality, as they reported it.
  const seen = useRef(reports);
  useEffect(() => {
    for (const [identity, q] of Object.entries(reports)) {
      if (seen.current[identity] !== q) add({ at: now(), text: `${nameOf(identity)}: ${q}` });
    }
    seen.current = reports;
  }, [reports]);

  return (
    <aside className="panel">
      <h2>Connection</h2>
      <ul className="people">
        {participants.map((p) => {
          const q = p.isLocal ? p.connectionQuality : reports[p.identity];
          return (
            <li key={p.identity} data-quality={q ?? 'unknown'}>
              <span className={`dot ${q ?? 'unknown'}`} aria-hidden /> {p.isLocal ? 'You' : (p.name ?? p.identity)}: {q ?? 'no report yet'}
            </li>
          );
        })}
      </ul>
      <dl className="stats">
        <dt>Round trip</dt>
        <dd data-stat="rtt">{fmt(stats?.rttMs ?? null, 'ms')}</dd>
        <dt>Packet loss</dt>
        <dd data-stat="loss">{fmt(stats?.packetLoss ?? null, '%', 100)}</dd>
        <dt>Sending</dt>
        <dd>{fmt(stats ? stats.bitrateUp : null, 'kbit/s', 1 / 1000)}</dd>
        <dt>Receiving</dt>
        <dd>{fmt(stats ? stats.bitrateDown : null, 'kbit/s', 1 / 1000)}</dd>
        <dt>Path</dt>
        <dd>{stats?.connectionType ?? '-'}</dd>
      </dl>
      <h3>Changes</h3>
      <ol className="log">
        {log.map((l, i) => (
          <li key={i}>
            <time>{new Date(l.at).toLocaleTimeString()}</time> {l.text}
          </li>
        ))}
      </ol>
    </aside>
  );
}
