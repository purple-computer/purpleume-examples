'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useParticipants, useRoom, VideoTrack, type ParticipantState } from '@purpleume/react';

/** Joins the group's room. Every token, including those for reconnects, comes from the token route. */
export function Call({ groupId }: { groupId: string }) {
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');

  // Called to join and again on every reconnect: the route checks the
  // membership each time, so a removed member gets no new token.
  const getToken = useCallback(async () => {
    const res = await fetch(`/api/rooms/${groupId}/token`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body.token as string;
  }, [groupId]);

  if (!joined) {
    return (
      <>
        <button onClick={() => (setNote(''), setJoined(true))}>Join the call</button>
        {note && <p role="alert">{note}</p>}
      </>
    );
  }
  return (
    <RoomProvider
      getToken={getToken}
      onError={(err) => {
        setJoined(false);
        setNote(err.message);
      }}
      onDisconnected={(reason) => {
        setJoined(false);
        setNote(reason === 'kicked' ? 'You were removed from this group and its call.' : reason === 'client_initiated' ? '' : `The call ended: ${reason}.`);
      }}
    >
      <Room />
      <RoomAudio />
    </RoomProvider>
  );
}

function Room() {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : 'In the call'}</span>
      </p>
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});
