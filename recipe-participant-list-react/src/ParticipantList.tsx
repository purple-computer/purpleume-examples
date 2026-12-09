import { memo, useState } from 'react';
import { type ParticipantState, useParticipants, useRoom, useRoomEvent } from '@purpleume/react';

import { addLine, displayName, filterByName, leftNotice, QUALITY, sourceState, type LogLine, type SourceState } from './roster';

let nextLine = 1;

/** The People panel: everyone in the room, with their microphone, camera, screen and connection. */
export function ParticipantList() {
  // purpleume:excerpt start
  // Everyone in the room, you first. A participant who changed (joined, left,
  // muted, published, connection quality) is a new object; the others keep
  // theirs, so memo rows are drawn again only when they have to be.
  const participants = useParticipants();
  const { state } = useRoom();
  const [search, setSearch] = useState('');
  const [log, setLog] = useState<readonly LogLine[]>([]);
  const note = (text: string) => setLog((l) => addLine(l, text, Date.now(), nextLine++));

  // The list itself needs no events; the log does. participantJoined fires
  // only for people who come after you, not for those already there.
  useRoomEvent('participantJoined', ({ participant }) => note(`${displayName(participant)} joined`));
  useRoomEvent('participantLeft', ({ participant, reason }) => note(leftNotice(displayName(participant), reason)));

  const shown = filterByName(participants, search);
  // purpleume:excerpt end

  return (
    <aside className={state === 'reconnecting' ? 'people stale' : 'people'} aria-busy={state === 'reconnecting'}>
      <h2>
        People <span className="count">{participants.length}</span>
      </h2>
      <input type="search" aria-label="Search by name" placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul>
        {shown.map((p) => (
          <Row key={p.identity} participant={p} />
        ))}
      </ul>
      {shown.length === 0 && <p className="empty">Nobody matches</p>}
      <h3>Activity</h3>
      <ol className="log">
        {log.map((line) => (
          <li key={line.id}>
            <time>{new Date(line.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time> {line.text}
          </li>
        ))}
      </ol>
    </aside>
  );
}

const WORDS: Record<SourceState, string> = { on: 'on', muted: 'muted', off: 'off' };

const Row = memo(function Row({ participant: p }: { participant: ParticipantState }) {
  const mic = sourceState(p.microphone);
  const cam = sourceState(p.camera);
  return (
    <li data-identity={p.identity}>
      <span className={`dot ${p.connectionQuality}`} title={QUALITY[p.connectionQuality]} aria-label={QUALITY[p.connectionQuality]} />
      {/* Names as React children, never as HTML. */}
      <span className="name">{p.isLocal ? `${displayName(p)} (you)` : displayName(p)}</span>
      <span className={`src mic ${mic}`} title={`Microphone ${WORDS[mic]}`}>
        Mic {WORDS[mic]}
      </span>
      <span className={`src cam ${cam}`} title={`Camera ${WORDS[cam]}`}>
        Cam {WORDS[cam]}
      </span>
      {p.screen && <span className="src screen on">Sharing</span>}
    </li>
  );
});
