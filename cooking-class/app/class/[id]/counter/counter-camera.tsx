'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomProvider, useCamera, useMediaDevices, useRoom, VideoTrack } from '@purpleume/react';

import { post } from '../../../post';

// The counter device joins as its own participant, instructor-counter, with
// a token that allows the camera only. It plays nothing and sends no sound.
export function CounterCamera({ id }: { id: string }) {
  const [code, setCode] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => setCode(new URLSearchParams(location.hash.slice(1)).get('c')), []);
  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/classes/${id}/token`, { role: 'counter', code })).token, [id, code]);

  if (!code) return <p>Open the code on the instructor&apos;s screen with this device.</p>;
  if (joined) {
    return (
      <RoomProvider getToken={getToken} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(`Stopped: ${r}`))}>
        <Camera />
      </RoomProvider>
    );
  }
  return (
    <section>
      <p>Point this device down at the counter, then start. Keep this page in front: browsers stop the camera when the page goes to the background.</p>
      <button id="start-counter" onClick={() => setJoined(true)}>
        Start the counter camera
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
  const cameras = useMediaDevices('videoinput');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    // The back camera of a tablet or phone; a computer takes its only camera.
    camera.start({ facingMode: 'environment' }).catch(() => {});
  }, [state, camera]);

  // Keep the screen on during the class, where the browser allows it.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock?.request('screen').then((l) => (lock = l), () => {});
    return () => void lock?.release();
  }, []);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <section>
      <p className="controls">
        <select aria-label="Camera" onChange={(e) => void camera.start({ deviceId: e.target.value }).catch(() => {})} defaultValue="">
          <option value="" disabled>
            Choose a camera
          </option>
          {cameras.devices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Camera ${i + 1}`}
            </option>
          ))}
        </select>
        <button onClick={() => void disconnect()}>Stop</button>
        <span id="counter-state">{camera.enabled ? 'Sending the counter view' : camera.error ? `Camera: ${camera.error.message}` : 'Starting the camera...'}</span>
      </p>
      {camera.track && <VideoTrack track={camera.track} mirror={false} />}
    </section>
  );
}
