'use client';

import { useEffect, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useLocalParticipant, useMicrophone, useRoom, VideoTrack } from '@purpleume/react';

import { post, type Board, type PublicQuestion } from '../types';
import { useServerMessage } from '../use-server-message';

export function GuestView() {
  const [live, setLive] = useState(false);
  const [error, setError] = useState('');
  if (!live) {
    return (
      <p className="controls">
        <button onClick={() => setLive(true)}>Go on camera</button>
        {error && <span role="alert">{error}</span>}
      </p>
    );
  }
  return (
    <RoomProvider
      getToken={async () => (await post('/api/staff/token')).token as string}
      options={{ messages: true }}
      onError={(err) => setError(err.message)}
      onDisconnected={() => setLive(false)}
    >
      <OnCamera />
      <RoomAudio />
    </RoomProvider>
  );
}

function OnCamera() {
  const { state, disconnect } = useRoom();
  const me = useLocalParticipant();
  const camera = useCamera();
  const microphone = useMicrophone();
  const [current, setCurrent] = useState<PublicQuestion | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);
  useEffect(() => {
    void fetch('/api/questions', { cache: 'no-store' })
      .then((r) => r.json())
      .then((b: Board) => setCurrent(b.current));
  }, []);
  // The same message the viewers get, so the guest reads the same text.
  useServerMessage('question', (data) => setCurrent((data as { question: PublicQuestion | null }).question));

  return (
    <>
      <p className="controls">
        <span role="status">{state === 'connected' ? 'On camera' : 'Connecting...'}</span>
        <button onClick={() => void disconnect()}>Leave</button>
      </p>
      <div className="card big" id="card">
        {current ? (
          <>
            <small>{current.name} asks</small>
            {current.text}
          </>
        ) : (
          <span className="muted">No question on screen. Talk to the viewers, or wait for the moderator.</span>
        )}
      </div>
      {me?.camera ? <VideoTrack track={me.camera} /> : <div className="off">Camera off</div>}
    </>
  );
}
