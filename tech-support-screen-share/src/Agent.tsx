import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useMessages, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { contentBox, encodePointer, POINTER_MS, POINTER_TOPIC, toFraction } from './pointer';
import { ticketNotes, type Note, type Session } from './session';

// The agent's console: the code to read out, the customer's screen large,
// a click on it to point, and the ticket's notes on the side.
export function Agent({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const pointers = useMessages(POINTER_TOPIC);
  const customer = useParticipants().find((p) => p.identity.startsWith('customer-'));
  const [stopped, setStopped] = useState(false);
  const [left, setLeft] = useState('');
  const [echo, setEcho] = useState<{ x: number; y: number } | null>(null);
  const [problem, setProblem] = useState('');
  const [notes, setNotes] = useState<Note[] | null>(null);

  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    microphone.start().catch((err: Error) => setProblem(describe(err)));
  }, [state, microphone]);

  useRoomEvent('trackUnpublished', ({ participant, publication }) => {
    if (participant.identity.startsWith('customer-') && publication.source === 'screen') setStopped(true);
  });
  useRoomEvent('trackPublished', ({ publication }) => {
    if (publication.source === 'screen') setStopped(false);
  });
  useRoomEvent('participantLeft', ({ participant, reason }) => {
    if (participant.identity.startsWith('customer-')) setLeft(`${participant.name ?? 'The customer'} left (${reason ?? 'unknown'}).`);
  });
  useRoomEvent('participantJoined', ({ participant }) => {
    if (participant.identity.startsWith('customer-')) setLeft('');
  });

  useEffect(() => {
    if (!echo) return;
    const t = setTimeout(() => setEcho(null), POINTER_MS);
    return () => clearTimeout(t);
  }, [echo]);

  // A click on the screen: its place as fractions of the picture, to the
  // customer only. The first message after joining can find the message
  // connection still opening (not_connected): send once more.
  async function point(e: MouseEvent<HTMLDivElement>) {
    const video = e.currentTarget.querySelector('video');
    if (!video || !customer) return;
    const rect = video.getBoundingClientRect();
    const at = toFraction(e.clientX - rect.left, e.clientY - rect.top, contentBox(rect.width, rect.height, video.videoWidth, video.videoHeight));
    if (!at) return;
    // The echo on the agent's side, in pixels of the box clicked.
    const box = e.currentTarget.getBoundingClientRect();
    setEcho({ x: e.clientX - box.left, y: e.clientY - box.top });
    setProblem('');
    for (let i = 0; i < 2; i++) {
      try {
        await pointers.send(encodePointer(at), { to: [customer.identity] });
        return;
      } catch (err) {
        if (i === 1 || (err as { code?: string }).code !== 'not_connected') return setProblem(`Pointer not sent: ${describe(err as Error)}`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  async function loadNotes() {
    try {
      setNotes(await ticketNotes(session));
    } catch (err) {
      setProblem((err as Error).message);
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  const screen = customer?.screen && !customer.screen.muted ? customer.screen : undefined;
  const who = customer?.name ?? 'The customer';

  return (
    <div className="agent">
      <div className="main">
        <p className="controls">
          <span role="status" id="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `Ticket ${session.ticket}`}
          </span>
          <button onClick={() => void microphone.toggle()}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <button onClick={() => void disconnect()}>End the session</button>
        </p>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {screen ? (
          <>
            <p className="note">Click on the screen to point. {who} sees a marker at the same place.</p>
            <div className="screen" id="screen" onClick={(e) => void point(e)}>
              <VideoTrack track={screen} />
              {echo && <span className="marker" style={{ left: echo.x, top: echo.y }} />}
            </div>
          </>
        ) : customer ? (
          <p className="waiting" id="waiting">
            {stopped ? `${who} stopped sharing.` : `${who} is here. Waiting for a shared window...`}
          </p>
        ) : (
          <section className="code-box">
            {left && <p id="left">{left}</p>}
            <p>Read this code to the customer. It works once, for 10 minutes.</p>
            <p className="code" id="code">
              {session.code}
            </p>
            <p className="note">They open this site and type it in.</p>
          </section>
        )}
      </div>
      <aside className="panel">
        <h2>Ticket {session.ticket}</h2>
        <button id="notes-load" onClick={() => void loadNotes()}>
          {notes ? 'Refresh notes' : 'Show notes'}
        </button>
        {notes && (
          <ul id="notes">
            {notes.length === 0 ? <li>No notes yet. One is written when a session ends.</li> : notes.map((n) => <li key={n.at}>{`${new Date(n.at).toLocaleString()}: ${n.text}`}</li>)}
          </ul>
        )}
      </aside>
    </div>
  );
}
