'use client';

import { useEffect, useRef, useState } from 'react';
import { useCamera, useMessages, useMicrophone, useParticipants, useRoom, VideoTrack } from '@purpleume/react';

export async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((data.error as string) ?? `The server answered ${res.status}.`);
  return data;
}

/** Starts the camera and the microphone once, when connected. */
export function usePublish(): void {
  const { state } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);
}

/**
 * The end of the current turn: from the polled state, or at once from the
 * server's `turn` message when the countdown starts. `offset` is the server's
 * clock minus this computer's.
 */
export function useEndsAt(polled: number, offset: number): number {
  const { messages } = useMessages('turn');
  const last = messages.at(-1);
  const fromMessage = last && !last.from ? (JSON.parse(last.payload) as { endsAt: number }).endsAt : 0;
  return (fromMessage > polled ? fromMessage : polled) - offset;
}

export function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  if (!endsAt) return <span className="muted">The countdown starts when both of you are in the room.</span>;
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return (
    <span className={left <= 10 ? 'clock warn' : 'clock'} id="clock">
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
      {left <= 10 && left > 0 ? ' - time to say goodbye' : ''}
    </span>
  );
}

/** The talent large, the fan beside. */
export function Tiles() {
  const people = [...useParticipants()].sort((a, b) => Number(b.identity === 'talent') - Number(a.identity === 'talent'));
  return (
    <div className="tiles">
      {people.map((p) => (
        <figure key={p.identity} data-identity={p.identity}>
          {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
          <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
        </figure>
      ))}
    </div>
  );
}
