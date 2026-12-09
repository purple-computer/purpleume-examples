'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomProvider, useCamera, useRoom, VideoTrack } from '@purpleume/react';

// The phone joins as its own participant, teacher-hands, with a token that
// allows the camera only. It plays nothing and sends no sound.
export function HandsCamera({ id }: { id: string }) {
  const [code, setCode] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => setCode(new URLSearchParams(location.hash.slice(1)).get('c')), []);

  const getToken = useMemo(
    () => async () => {
      const res = await fetch(`/api/lessons/${id}/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'hands', code }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      return data.token as string;
    },
    [id, code],
  );

  if (!code) return <p>Scan the QR code on the teacher&apos;s screen.</p>;
  if (joined) {
    return (
      <RoomProvider getToken={getToken} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(`Left: ${r}`))}>
        <Camera />
      </RoomProvider>
    );
  }
  return (
    <section>
      <p>Put the phone on a stand above your hands, then start. Keep this page in front: the browser stops the camera when it goes to the background.</p>
      <button id="start-hands" onClick={() => setJoined(true)}>
        Start the hands camera
      </button>
      <p role="status" id="status">
        {status}
      </p>
    </section>
  );
}

function Camera() {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start({ facingMode: 'environment' }).catch(() => {});
  }, [state, camera]);

  // Keep the screen on during the lesson, where the browser allows it.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock?.request('screen').then((l) => (lock = l), () => {});
    return () => void lock?.release();
  }, []);

  async function flip() {
    const next = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    await camera.start({ facingMode: next }).catch(() => {});
  }

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <section>
      <p className="controls">
        <button onClick={() => void flip()}>Switch camera</button>
        <button onClick={() => void disconnect()}>Stop</button>
        <span id="hands-state">{camera.enabled ? 'Sending the hands camera' : camera.error ? `Camera: ${camera.error.message}` : 'Starting the camera...'}</span>
      </p>
      {camera.track && <VideoTrack track={camera.track} />}
    </section>
  );
}
