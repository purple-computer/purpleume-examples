'use client';

import { useState } from 'react';
import { RoomProvider } from '@purpleume/react';

import { describe, getToken, Program, useMatch } from './stage';

// The viewer's page: the program of the match on air.
export default function Watch() {
  const match = useMatch();
  const [watching, setWatching] = useState(false);
  const [note, setNote] = useState('');
  if (match === undefined) return <main>Loading...</main>;
  return (
    <main className="wide">
      <h1>{match ? match.name : 'Esports casting'}</h1>
      {note && <p role="status">{note}</p>}
      {!match && <p>No match is on air yet.</p>}
      {match && !watching && (
        // The click also lets the browser play sound.
        <button id="watch" onClick={() => setWatching(true)}>
          Watch
        </button>
      )}
      {match && watching && (
        <RoomProvider
          key={match.room}
          getToken={getToken}
          onError={(err) => {
            setWatching(false);
            setNote(describe(err));
          }}
          onDisconnected={(reason) => {
            // room_closed: the producer switched matches; the next poll joins the new room.
            if (reason !== 'room_closed' && reason !== 'client_initiated') setNote(`Disconnected: ${reason}.`);
          }}
        >
          <Program />
        </RoomProvider>
      )}
    </main>
  );
}
