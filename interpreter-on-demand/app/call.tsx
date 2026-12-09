'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useParticipants, useRoom, VideoTrack, type ParticipantState } from '@purpleume/react';

import { post } from './post';

const PAIRS = ['en-ja', 'en-es', 'en-zh', 'en-pt'];
type Access = { id: string } | { code: string };
type Status = { request: null | { pair: string; status: 'searching' | 'offered' | 'joining' | 'done'; interpreter?: string }; minutes: { pair: string; minutes: number }[] };

/** The call, for the host (by call id) and the guest (by the link's code). */
export function Call({ access, name, onEnded }: { access: Access; name: string; onEnded: (text: string) => void }) {
  return (
    <RoomProvider
      getToken={async () => (await post('/api/calls/token', { ...access, name })).token as string}
      options={{ messages: true }}
      onError={(err) => onEnded(err.message)}
      onDisconnected={(reason) => onEnded(reason === 'client_initiated' ? 'You left the call.' : `The call ended: ${reason}.`)}
    >
      <InCall access={access} />
      <RoomAudio />
    </RoomProvider>
  );
}

function InCall({ access }: { access: Access }) {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const participants = useParticipants();
  const [status, setStatus] = useState<Status>({ request: null, minutes: [] });
  const [pair, setPair] = useState(PAIRS[0]);
  const [error, setError] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  const refresh = useCallback(async () => {
    setStatus((await post('/api/calls/status', access)) as Status);
  }, [access]);
  // The server's status messages make the line change at once; the poll
  // also moves the search on when nobody answers an offer.
  const updates = useMessages('interpreter').messages.filter((m) => !m.from);
  useEffect(() => {
    void refresh();
  }, [refresh, updates.length]);
  useEffect(() => {
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = (path: string, body: unknown) => async () => {
    try {
      await post(path, { ...access, ...(body as object) });
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    await refresh();
  };

  // The interpreter's tile goes between the two callers.
  const interpreter = participants.find((p) => p.identity.startsWith('interpreter-'));
  const callers = participants.filter((p) => p !== interpreter);
  const r = status.request;
  const line =
    !r || r.status === 'done'
      ? null
      : r.status === 'joining'
        ? interpreter
          ? `Interpreter ${r.interpreter ?? ''} connected (${r.pair}).`
          : `Interpreter ${r.interpreter ?? ''} is joining...`
        : `Looking for an interpreter for ${r.pair}...`;

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <>
      <div className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        {!r || r.status === 'done' ? (
          <>
            <select value={pair} onChange={(e) => setPair(e.target.value)} aria-label="Language pair">
              {PAIRS.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <button onClick={act('/api/calls/interpreter', { pair })}>Request interpreter</button>
          </>
        ) : (
          <button onClick={act('/api/calls/release', {})}>Done with interpreter</button>
        )}
        {line && (
          <span className="status" role="status" id="interpreter-status">
            {line}
          </span>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
      <div className="tiles">
        {callers[0] && <Tile p={callers[0]} />}
        {interpreter && <Tile p={interpreter} />}
        {callers.slice(1).map((p) => (
          <Tile key={p.identity} p={p} />
        ))}
      </div>
      {status.minutes.length > 0 && (
        <p className="muted" id="minutes">
          Interpreted: {status.minutes.map((m) => `${m.minutes} min (${m.pair})`).join(', ')}
        </p>
      )}
    </>
  );
}

function Tile({ p }: { p: ParticipantState }) {
  return (
    <figure data-identity={p.identity} className={p.identity.startsWith('interpreter-') ? 'interpreter' : undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
}
