'use client';

// The member in the live room: the host large, a raised hand, and the camera
// and microphone on the speaker plan.
import Link from 'next/link';
import { useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useRoom } from '@purpleume/react';

import { fetchJson } from '../fetch-json';
import { describe, HOST_IDENTITY, Stage } from '../stage';

export function Live({ plan }: { plan: 'member' | 'speaker' }) {
  const [ended, setEnded] = useState('');
  if (ended)
    return (
      <main>
        <p id="ended" role="status">
          {ended}
        </p>
        <Link href="/">Back</Link>
      </main>
    );
  return (
    <main className="wide">
      <h1>Live</h1>
      <RoomProvider
        getToken={async () => (await fetchJson<{ token: string }>('/api/token', { method: 'POST' })).token}
        options={{ messages: true }}
        onError={(err) => setEnded(describe(err))}
        onDisconnected={(reason) =>
          setEnded(reason === 'kicked' ? 'Your subscription has ended, so you were taken out of the live room.' : reason === 'client_initiated' ? 'You left.' : `The connection ended: ${reason}.`)
        }
      >
        <Controls plan={plan} />
        <Stage />
        <RoomAudio />
      </RoomProvider>
    </main>
  );
}

function Controls({ plan }: { plan: 'member' | 'speaker' }) {
  const { state, disconnect } = useRoom();
  const hand = useMessages('hand');
  const camera = useCamera();
  const microphone = useMicrophone();
  const [note, setNote] = useState('');

  async function raiseHand() {
    // Right after joining the message channel can still be opening: retry
    // not_connected a few times.
    for (let attempt = 0; ; attempt++) {
      try {
        await hand.send('raised', { to: [HOST_IDENTITY] });
        return setNote('The host sees your raised hand.');
      } catch (err) {
        if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) return setNote(describe(err as Error));
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <p className="controls">
      {state === 'reconnecting' && <span role="status">Reconnecting...</span>}
      <button id="raise-hand" onClick={raiseHand}>
        Raise hand
      </button>
      {plan === 'speaker' && (
        <>
          <button onClick={() => void camera.toggle().catch((e: Error) => setNote(describe(e)))}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
          <button onClick={() => void microphone.toggle().catch((e: Error) => setNote(describe(e)))}>{microphone.enabled ? 'Mute' : 'Microphone on'}</button>
        </>
      )}
      <button onClick={() => void disconnect()}>Leave</button>
      {note && <span role="status">{note}</span>}
    </p>
  );
}
