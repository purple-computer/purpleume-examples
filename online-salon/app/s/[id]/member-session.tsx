'use client';

// A member in a live session: the stage, the chat, a raised hand, and the
// camera and microphone once the host brings them on.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useRoom } from '@purpleume/react';

import { fetchJson } from '../../fetch-json';
import { Chat, describe, HOST_IDENTITY, sendWithRetry, Stage } from '../../room-parts';

export function MemberSession({ id }: { id: string }) {
  // A new key joins again with a new token: when the host brings the member
  // on camera or takes them off, the grants change.
  const [version, setVersion] = useState(0);
  const [speaker, setSpeaker] = useState(false);
  const [ended, setEnded] = useState('');

  if (ended)
    return (
      <main>
        <p id="ended" role="status">
          {ended}
        </p>
        <Link href="/">Back to the calendar</Link>
      </main>
    );
  return (
    <main className="wide">
      <RoomProvider
        key={version}
        getToken={async () => {
          const answer = await fetchJson<{ token: string; speaker: boolean }>(`/api/sessions/${id}/token`, { method: 'POST' });
          setSpeaker(answer.speaker);
          return answer.token;
        }}
        options={{ messages: true }}
        onError={(err) => setEnded(describe(err))}
        // Not called when a new key unmounts the provider.
        onDisconnected={(reason) => {
          setEnded(reason === 'kicked' ? 'You were removed from this session.' : reason === 'client_initiated' ? 'You left the session.' : reason === 'room_closed' ? 'The session has ended.' : `The connection ended: ${reason}.`);
        }}
      >
        <InSession
          speaker={speaker}
          onStageChange={() => setVersion((v) => v + 1)}
        />
        <RoomAudio />
      </RoomProvider>
    </main>
  );
}

function InSession({ speaker, onStageChange }: { speaker: boolean; onStageChange: () => void }) {
  const { state, disconnect } = useRoom();
  const hand = useMessages('hand');
  const camera = useCamera();
  const microphone = useMicrophone();
  // From the server (no sender): the host brought this member on or off.
  const stage = useMessages('stage').messages.filter((m) => !m.from);
  const [note, setNote] = useState('');
  const seen = useRef(0);

  useEffect(() => {
    if (stage.length > seen.current) {
      seen.current = stage.length;
      onStageChange();
    }
  }, [stage.length, onStageChange]);

  useEffect(() => {
    if (state !== 'connected' || !speaker) return;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
    // Once per connection: the hooks' objects are left out on purpose.
  }, [state, speaker]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <div className="call">
      <div>
        {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
        {speaker && <p className="notice" id="on-stage">The host brought you on camera.</p>}
        <Stage />
        <p className="controls">
          <button
            id="raise-hand"
            onClick={() =>
              sendWithRetry(() => hand.send('raised', { to: [HOST_IDENTITY] })).then(
                () => setNote('The host sees your raised hand.'),
                (err: Error) => setNote(describe(err)),
              )
            }
          >
            Raise hand
          </button>
          {speaker && <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>}
          <button onClick={() => void disconnect()}>Leave</button>
          {note && <span role="status">{note}</span>}
        </p>
      </div>
      <Chat />
    </div>
  );
}
