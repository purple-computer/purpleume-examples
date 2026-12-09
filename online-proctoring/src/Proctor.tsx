import { memo, useState } from 'react';
import { type ParticipantState, useMessages, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { candidateStatus, encodeWarning, WARNING_MAX, WARNING_TOPIC } from './exam';
import { removeCandidate, type Session } from './session';

const LOG_KEEP = 50;

// The proctor's page: a grid of every candidate's camera with what is
// missing, one candidate opened with camera and screen side by side, a
// warning to one candidate, and Remove.
export function Proctor({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const playback = usePlaybackBlocked();
  const warnings = useMessages(WARNING_TOPIC);
  const [openId, setOpenId] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const add = (line: string) => setLog((l) => [`${new Date().toLocaleTimeString()} ${line}`, ...l].slice(0, LOG_KEEP));

  // The grid shows the state; the log keeps when it changed.
  useRoomEvent('trackUnpublished', ({ participant, publication }) => {
    if (publication.source !== 'microphone') add(`${participant.name ?? participant.identity}: ${publication.source} stopped`);
  });
  useRoomEvent('trackMuted', ({ participant, publication, muted }) => {
    if (!participant.isLocal) add(`${participant.name ?? participant.identity}: ${publication.source} ${muted ? 'muted' : 'on again'}`);
  });
  useRoomEvent('participantLeft', ({ participant, reason }) => add(`${participant.name ?? participant.identity} left (${reason ?? 'unknown'})`));

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  const candidates = participants.filter((p) => !p.isLocal && p.identity.startsWith('candidate-'));
  const open = candidates.find((p) => p.identity === openId);

  // A warning goes to one identity: the other candidates never see it.
  async function warn(p: ParticipantState, text: string): Promise<string> {
    try {
      await warnings.send(encodeWarning(text), { to: [p.identity] });
      add(`warning to ${p.name ?? p.identity}: ${text}`);
      return '';
    } catch (err) {
      return `Not sent: ${describe(err as Error)}`;
    }
  }

  // Remove asks the server, which checks the proctor's seat, calls
  // participants.remove with ban, and refuses the attempt a new token.
  async function remove(p: ParticipantState, reason: string): Promise<string> {
    try {
      await removeCandidate(session, p.identity, reason);
      add(`removed ${p.name ?? p.identity}: ${reason}`);
      if (openId === p.identity) setOpenId(null);
      return '';
    } catch (err) {
      return (err as Error).message;
    }
  }

  return (
    <div className="proctor">
      <p className="controls">
        <span id="status" role="status">
          {state === 'reconnecting' ? 'Reconnecting...' : `Proctoring ${session.exam}: ${candidates.length} candidate${candidates.length === 1 ? '' : 's'}`}
        </span>
        <button onClick={() => void disconnect()}>Leave</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
      </p>
      {open && <Detail key={open.identity} candidate={open} onClose={() => setOpenId(null)} onWarn={warn} onRemove={remove} />}
      <div className="grid">
        {candidates.length === 0 && <p className="note">No candidates yet.</p>}
        {candidates.map((p) => (
          <CandidateTile key={p.identity} candidate={p} onOpen={() => setOpenId(p.identity)} />
        ))}
      </div>
      <h2>Log</h2>
      <ol className="log" id="log">
        {log.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ol>
    </div>
  );
}

// One small tile: the camera (a low simulcast layer at this size) and what
// is missing. A missing screen or camera is what the proctor must not miss.
const CandidateTile = memo(function CandidateTile({ candidate: p, onOpen }: { candidate: ParticipantState; onOpen: () => void }) {
  const status = candidateStatus(p);
  const name = p.name ?? p.identity;
  return (
    <figure className={`tile${status.flags.length ? ' flagged' : ''}`} data-identity={p.identity}>
      {status.camera && p.camera ? <VideoTrack track={p.camera} /> : <div className="off">{name}</div>}
      <figcaption>
        <strong>{name}</strong>
        <span className="flags">{status.flags.length ? status.flags.join(', ') : 'camera, microphone and screen on'}</span>
        <button onClick={onOpen}>Open</button>
      </figcaption>
    </figure>
  );
});

function Detail({
  candidate: p,
  onClose,
  onWarn,
  onRemove,
}: {
  candidate: ParticipantState;
  onClose: () => void;
  onWarn: (p: ParticipantState, text: string) => Promise<string>;
  onRemove: (p: ParticipantState, reason: string) => Promise<string>;
}) {
  const [warning, setWarning] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const name = p.name ?? p.identity;
  return (
    <section className="detail" id="detail" data-identity={p.identity}>
      <h2>
        {name} <button onClick={onClose}>Close</button>
      </h2>
      <div className="pair">
        <figure>
          {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
          <figcaption>Camera</figcaption>
        </figure>
        <figure className="screen">
          {p.screen && !p.screen.muted ? <VideoTrack track={p.screen} /> : <div className="off">Screen not shared</div>}
          <figcaption>Screen</figcaption>
        </figure>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!warning.trim()) return;
          void onWarn(p, warning.trim()).then((err) => {
            setError(err);
            if (!err) setWarning('');
          });
        }}
      >
        <input id="warning-text" aria-label="Warning" maxLength={WARNING_MAX} value={warning} placeholder="Eyes on your screen, please" onChange={(e) => setWarning(e.target.value)} />
        <button id="warn" disabled={!warning.trim()}>
          Send warning
        </button>
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) void onRemove(p, reason.trim()).then(setError);
        }}
      >
        <input id="remove-reason" aria-label="Reason" maxLength={200} value={reason} placeholder="Reason for the record" onChange={(e) => setReason(e.target.value)} />
        <button id="remove" disabled={!reason.trim()}>
          Remove from the exam
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
