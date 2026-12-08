import { useState } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';
import { PurpleumeError } from '@purpleume/rtc';

import { Call } from './Call';
import { describe } from './describe';

// Each tab is a different participant. A second join with the same identity
// would replace the first.
const identity = `user-${Math.random().toString(36).slice(2, 8)}`;

async function getToken(): Promise<string> {
  const res = await fetch(`/token?identity=${identity}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

export function App() {
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('Not connected');

  return (
    <main>
      <h1>purpleUMe React example</h1>
      {joined ? (
        // Mounting the provider joins the room; unmounting it leaves.
        <RoomProvider
          getToken={getToken}
          onError={(err) => {
            setJoined(false);
            setStatus(describe(err));
          }}
          onDisconnected={(reason, error) => {
            setJoined(false);
            setStatus(
              error instanceof PurpleumeError && error.reason === 'spending_limit'
                ? 'The room was closed: the account reached its monthly spending limit'
                : `Left the room: ${reason}`,
            );
          }}
        >
          <Call identity={identity} />
          {/* Plays everyone else's microphone. */}
          <RoomAudio />
        </RoomProvider>
      ) : (
        <>
          <p>
            <button onClick={() => setJoined(true)}>Join</button>
          </p>
          <p role="status">{status}</p>
        </>
      )}
    </main>
  );
}
