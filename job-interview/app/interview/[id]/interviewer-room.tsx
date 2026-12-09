'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useParticipants, useRoom, VideoTrack } from '@purpleume/react';

import { isInterviewer, PANEL_TOPIC, panelRecipients, RECORDER_IDENTITY } from '@/lib/panel';

interface Card {
  scores: Record<string, number>;
  notes: string;
}
interface Status {
  consentAt: number | null;
  recording: { state: string; files: string[]; error?: string };
  finishedAt: number | null;
}

async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export function InterviewerRoom(props: { id: string; me: { id: string; name: string }; criteria: string[]; initialCard: Card | null; recorderReady: boolean }) {
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  // The token route checks the session cookie; it is asked again on reconnects.
  const getToken = useMemo(() => async () => (await call<{ token: string }>(`/api/interviews/${props.id}/token`, 'POST', {})).token, [props.id]);

  return (
    <div className="room">
      <div>
        {joined ? (
          <RoomProvider getToken={getToken} options={{ messages: true }} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(`Left: ${r}`))}>
            <Call id={props.id} me={props.me.id} />
            <PanelChat me={props.me.id} />
            <RoomAudio />
          </RoomProvider>
        ) : (
          <p className="controls">
            <button id="join" onClick={() => setJoined(true)}>
              Join the interview
            </button>
            <span role="status">{status}</span>
          </p>
        )}
      </div>
      <div className="side">
        <Recording id={props.id} recorderReady={props.recorderReady} />
        <Scorecard id={props.id} criteria={props.criteria} initial={props.initialCard} />
      </div>
    </div>
  );
}

function Call({ id, me }: { id: string; me: string }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const [note, setNote] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  // The recorder is a participant too; it publishes nothing and gets no tile.
  const people = participants.filter((p) => p.identity !== RECORDER_IDENTITY);
  const recording = participants.some((p) => p.identity === RECORDER_IDENTITY);
  return (
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        {recording && (
          <span className="recording" id="rec-badge">
            Recording
          </span>
        )}
        <span role="status">{note}</span>
      </p>
      <div className="tiles">
        {people.map((p) => (
          <figure key={p.identity} className="tile" data-identity={p.identity}>
            {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
            <figcaption>
              {p.name ?? p.identity} {p.isLocal ? '(you)' : isInterviewer(p.identity) ? '(panel)' : '(candidate)'}{' '}
              {!p.isLocal && p.identity !== me && (
                <button
                  className="remove"
                  onClick={() =>
                    call(`/api/interviews/${id}/remove`, 'POST', { identity: p.identity }).then(
                      () => setNote(`Removed ${p.name ?? p.identity}`),
                      (e: Error) => setNote(e.message),
                    )
                  }
                >
                  Remove
                </button>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

/** Interviewer-only chat: every line goes with `to` set to the other interviewers. */
function PanelChat({ me }: { me: string }) {
  const { messages, canSend, send } = useMessages(PANEL_TOPIC, { limit: 200 });
  const participants = useParticipants();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const names = new Map(participants.map((p) => [p.identity, p.name ?? p.identity]));
  const to = panelRecipients(
    participants.map((p) => p.identity),
    me,
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    const line = text.trim();
    // No other interviewer in the room: nothing is sent (without `to` the line would reach everyone).
    if (!line || !to) return;
    try {
      await send(line, { to });
      setText('');
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="panel side">
      <section>
        <h2>Panel chat (the candidate does not see it)</h2>
        <ol className="lines" id="panel-lines">
          {messages.map((m) => (
            <li key={m.id}>
              <strong>{m.isLocal ? 'You' : (names.get(m.from?.identity ?? '') ?? m.from?.identity)}</strong> {m.payload}
            </li>
          ))}
        </ol>
        <form onSubmit={submit}>
          <input id="panel-text" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder={to ? 'To the panel' : 'No other interviewer here'} disabled={!canSend || !to} />
          <button id="panel-send" disabled={!canSend || !to || !text.trim()}>
            Send
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
      </section>
    </section>
  );
}

function Recording({ id, recorderReady }: { id: string; recorderReady: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = () => call<Status>(`/api/interviews/${id}`, 'GET').then((s) => live && setStatus(s), () => {});
    void load();
    const timer = setInterval(load, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id]);
  const state = status?.recording.state ?? 'off';
  return (
    <section>
      <h2>Recording</h2>
      <p id="rec-state">
        {status?.consentAt ? 'The candidate agreed to be recorded.' : 'The candidate has not agreed to be recorded.'} State: {state}
        {status?.recording.files.length ? ` (${status.recording.files.length} files)` : ''}
      </p>
      {recorderReady ? (
        <button id="record" disabled={!status?.consentAt || state === 'starting' || state === 'recording'} onClick={() => call(`/api/interviews/${id}/record`, 'POST').then(() => setError(''), (e: Error) => setError(e.message))}>
          Start recording
        </button>
      ) : (
        <p>Set RECORDER_URL and RECORDER_SECRET to record.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function Scorecard({ id, criteria, initial }: { id: string; criteria: string[]; initial: Card | null }) {
  const [card, setCard] = useState<Card>(initial ?? { scores: {}, notes: '' });
  const [saved, setSaved] = useState(initial ? 'Saved' : '');
  const first = useRef(true);
  // Saved as you type, a moment after the last change.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved('Saving...');
    const timer = setTimeout(() => {
      call(`/api/interviews/${id}/scorecard`, 'PUT', card).then(
        () => setSaved('Saved'),
        (e: Error) => setSaved(`Not saved: ${e.message}`),
      );
    }, 700);
    return () => clearTimeout(timer);
  }, [id, card]);
  return (
    <section className="scores">
      <h2>Your scorecard</h2>
      {criteria.map((c) => (
        <label key={c}>
          {c}
          <select value={card.scores[c] ?? ''} data-criterion={c} onChange={(e) => {
              const scores = { ...card.scores };
              if (e.target.value) scores[c] = Number(e.target.value);
              else delete scores[c];
              setCard({ ...card, scores });
            }}>
            <option value="">-</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ))}
      <textarea id="notes" rows={6} maxLength={5000} placeholder="Notes" value={card.notes} onChange={(e) => setCard({ ...card, notes: e.target.value })} />
      <p id="saved">{saved}</p>
    </section>
  );
}
