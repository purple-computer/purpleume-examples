'use client';

import { useEffect, useRef, useState } from 'react';
import { RoomProvider, useCamera, useMessages, useMicrophone, useRoom } from '@purpleume/react';

import { CrewSignIn, describe, getToken, Program, useCrew, useMatch } from '../stage';

// A caster's page: the game feed and the other caster, your camera and
// microphone, and the producer's cue lines.
export default function Cast() {
  const [as, refresh] = useCrew();
  const match = useMatch();
  const [note, setNote] = useState('');
  if (as === undefined || match === undefined) return <main>Loading...</main>;
  if (as === null || as === 'producer')
    return (
      <main>
        <h1>Caster sign-in</h1>
        <CrewSignIn roles={['caster-1', 'caster-2']} onDone={refresh} />
      </main>
    );
  return (
    <main className="wide">
      <h1>
        {match ? match.name : 'No match on air'} <span className="muted">- {as}</span>
      </h1>
      {note && <p role="status">{note}</p>}
      {match && (
        // messages: true opens the messages, which the cues arrive on.
        <RoomProvider key={match.room} getToken={getToken} options={{ messages: true }} onError={(err) => setNote(describe(err))}>
          <Desk />
        </RoomProvider>
      )}
    </main>
  );
}

function Desk() {
  const { state } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  // Cues come from the server: no `from`, so nobody in the room can fake one.
  const cues = useMessages('cue').messages.filter((m) => !m.from);
  const [note, setNote] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);
  return (
    <section aria-label="Caster desk">
      <div className="columns">
        <Program />
        <aside className="cues" aria-label="Cues">
          <h2>Cues</h2>
          <ol id="cues">
            {cues.map((m) => (
              <li key={m.id}>
                <span className="muted">{new Date(m.sentAt).toLocaleTimeString()}</span> {m.payload}
              </li>
            ))}
          </ol>
        </aside>
      </div>
      <p className="controls">
        <button id="mute" onClick={() => void microphone.setMuted(!microphone.muted).catch((err: Error) => setNote(describe(err)))}>
          {microphone.muted ? 'Unmute' : 'Mute'}
        </button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Stop camera' : 'Start camera'}</button>
        {microphone.mutedByServer && (
          <b id="muted-by-producer" className="over">
            Muted by the producer
          </b>
        )}
      </p>
      {note && <p role="status">{note}</p>}
    </section>
  );
}
