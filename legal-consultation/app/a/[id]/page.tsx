'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { RoomProvider } from '@purpleume/react';

import { Call, describe, tokenFrom } from '../../call';

type Info = { lawyer: string; area: string; start: number; end: number; status: string; window: 'early' | 'open' | 'over'; you: 'client' | 'lawyer' };

// The appointment page, for its client and its lawyer: a device check, then
// the consultation. The lawyer has End.
export default function AppointmentPage() {
  const { id } = useParams<{ id: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/appointments/${encodeURIComponent(id)}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setInfo(data);
    else setError(data.error ?? `The server answered ${res.status}.`);
  }, [id]);
  useEffect(() => {
    if (joined) return;
    void refresh();
    const t = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(t);
  }, [joined, refresh]);

  async function end() {
    await fetch(`/api/appointments/${encodeURIComponent(id)}/end`, { method: 'POST' });
  }

  if (error) return <main><p role="alert">{error}</p></main>;
  if (!info) return <main>Loading...</main>;
  const when = `${new Date(info.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} to ${new Date(info.end).toLocaleTimeString([], { timeStyle: 'short' })}`;
  return (
    <main className="wide">
      <h1>
        {info.area} consultation <span className="muted">with {info.lawyer}</span>
      </h1>
      <p className="muted">{when}</p>
      {note && <p role="status">{note}</p>}
      {info.status !== 'confirmed' && <p id="status">This appointment is {info.status}.</p>}
      {info.status === 'confirmed' && info.window === 'early' && <p id="early">The room opens 10 minutes before the start. Keep this page open.</p>}
      {info.status === 'confirmed' && info.window === 'over' && <p>This appointment is over.</p>}
      {info.status === 'confirmed' && info.window === 'open' && !joined && (
        <section aria-label="Before you join">
          <DeviceCheck />
          <button id="join" onClick={() => setJoined(true)}>
            Join the consultation
          </button>
        </section>
      )}
      {joined && (
        <RoomProvider
          getToken={tokenFrom(`/api/appointments/${encodeURIComponent(id)}/token`)}
          onError={(err) => {
            setJoined(false);
            setNote(describe(err));
          }}
          onDisconnected={(reason) => {
            setJoined(false);
            setNote(reason === 'room_closed' ? 'The consultation has ended.' : reason === 'client_initiated' ? '' : `The call ended: ${reason}.`);
            void refresh();
          }}
        >
          <Call otherLabel={info.you === 'lawyer' ? 'The client' : 'The lawyer'} onLeave={() => setJoined(false)} />
          {info.you === 'lawyer' && (
            <p>
              <button id="end" onClick={() => void end()}>
                End the consultation
              </button>
            </p>
          )}
        </RoomProvider>
      )}
      <p>
        <Link href={info.you === 'lawyer' ? '/firm' : '/'}>Back</Link>
      </p>
    </main>
  );
}

/** Shows the camera before joining, so the client knows it works. Nothing is sent. */
function DeviceCheck() {
  const video = useRef<HTMLVideoElement>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    let stream: MediaStream | undefined;
    let stop = false;
    navigator.mediaDevices
      .getUserMedia({ video: true, audio: true })
      .then((s) => {
        if (stop) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch((err: Error) => setNote(`Camera or microphone: ${err.message}`));
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="preview">
      <video ref={video} autoPlay playsInline muted />
      <p className="muted">{note || 'This is how you will appear.'}</p>
    </div>
  );
}
