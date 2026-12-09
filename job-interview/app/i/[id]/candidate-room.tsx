'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { RECORDER_IDENTITY } from '@/lib/panel';

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export function CandidateRoom({ id }: { id: string }) {
  const [key, setKey] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  const preview = useRef<HTMLVideoElement>(null);

  useEffect(() => setKey(new URLSearchParams(location.hash.slice(1)).get('k')), []);

  // Device check: the camera and microphone before joining.
  useEffect(() => {
    if (joined) return;
    let stream: MediaStream | undefined;
    navigator.mediaDevices
      .getUserMedia({ video: true, audio: true })
      .then((s) => {
        stream = s;
        if (preview.current) preview.current.srcObject = s;
        setStatus('Camera and microphone work.');
      })
      .catch((err: Error) => setStatus(`Camera or microphone not available: ${err.name}`));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [joined]);

  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/interviews/${id}/token`, { key })).token, [id, key]);

  async function join() {
    try {
      if (consent) await post(`/api/interviews/${id}/consent`, { key, consent: true });
      setJoined(true);
    } catch (err) {
      setStatus((err as Error).message);
    }
  }

  if (!key) return <p>Open the link exactly as you received it.</p>;
  if (joined) {
    return (
      <RoomProvider getToken={getToken} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(r === 'kicked' ? 'You were removed from the interview.' : `Left: ${r}`))}>
        <Call />
        <RoomAudio />
      </RoomProvider>
    );
  }
  return (
    <section>
      <video ref={preview} className="preview" autoPlay playsInline muted />
      <p role="status" id="status">
        {status}
      </p>
      <p className="notice">
        The interviewers may record this interview only if you agree. While it is recorded, you see <strong>Recording</strong> on your screen. Their notes and scores are private to them.
      </p>
      <label style={{ flexDirection: 'row', gap: '0.5rem' }}>
        <input id="consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I agree to this interview being recorded
      </label>
      <p>
        <button id="join" onClick={join}>
          Join the interview
        </button>
      </p>
    </section>
  );
}

function Call() {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);
  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  const recording = participants.some((p) => p.identity === RECORDER_IDENTITY);
  return (
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        {recording && (
          <span className="recording" id="rec-badge">
            Recording
          </span>
        )}
      </p>
      <div className="tiles">
        {participants
          .filter((p) => p.identity !== RECORDER_IDENTITY)
          .map((p) => (
            <figure key={p.identity} className="tile" data-identity={p.identity}>
              {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
              <figcaption>
                {p.name ?? p.identity} {p.isLocal ? '(you)' : ''}
              </figcaption>
            </figure>
          ))}
      </div>
    </section>
  );
}
