'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

/** Thrown by getToken when the session has ended: the page shows a sign-in link. */
class SignedOut extends Error {}

export function Call({ room, publish }: { room: string; publish: boolean }) {
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  const getToken = useMemo(
    () => async () => {
      const res = await fetch(`/api/rooms/${room}/token`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new SignedOut(data.error ?? 'sign in first');
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      return data.token as string;
    },
    [room],
  );
  if (signedOut) {
    return (
      <p role="alert" id="signed-out">
        Your session has ended. <a href={`/rooms/${room}`}>Sign in again</a>
      </p>
    );
  }
  if (joined) {
    return (
      <RoomProvider
        getToken={getToken}
        onError={(e) => (setJoined(false), e instanceof SignedOut ? setSignedOut(true) : setStatus(e.message))}
        onDisconnected={(reason, error) => {
          setJoined(false);
          if (error instanceof SignedOut) setSignedOut(true);
          else setStatus(reason === 'client_initiated' ? 'You left the call.' : reason === 'kicked' ? 'You were removed from the call.' : `The call ended: ${reason}`);
        }}
      >
        <Grid publish={publish} />
        <RoomAudio />
      </RoomProvider>
    );
  }
  return (
    <section>
      <p>{publish ? 'You join with your camera and microphone.' : 'You may watch and listen in this room.'}</p>
      <button id="join" onClick={() => setJoined(true)}>
        Join
      </button>
      <p role="status" id="status">
        {status}
      </p>
    </section>
  );
}

function Grid({ publish }: { publish: boolean }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current || !publish) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, publish, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <section>
      <p className="controls">
        {publish && <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>}
        {publish && <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>}
        <button id="leave" onClick={() => void disconnect()}>
          Leave
        </button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      <div className="grid">
        {participants.map((p) => (
          <figure key={p.identity} className="tile" data-identity={p.identity} data-local={p.isLocal ? '' : undefined}>
            {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">{p.isLocal && !publish ? 'Watching' : 'Camera off'}</div>}
            <figcaption>
              {p.name ?? p.identity}
              {p.isLocal ? ' (you)' : ''}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
