'use client';

// A link's page: who you are in the call (the server says), the interpreter's
// camera setup, then the call.
import { useEffect, useRef, useState } from 'react';

import { Call, INTERPRETER_CAMERA, type Role } from '../../call';
import { fetchJson } from '../../fetch-json';

type Info = { role: Role; name: string; interpreter: string };

export function Join({ code }: { code: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [joined, setJoined] = useState(false);
  const [ended, setEnded] = useState('');

  useEffect(() => {
    fetchJson<Info>(`/api/join/${code}`)
      .then(setInfo)
      .catch((err: Error) => setEnded(err.message));
  }, [code]);

  if (ended)
    return (
      <main>
        <p id="ended" role="status">
          {ended}
        </p>
      </main>
    );
  if (!info) return <main>Loading...</main>;
  if (joined)
    return (
      <main className="wide">
        <Call code={code} role={info.role} interpreter={info.interpreter} onEnded={setEnded} />
      </main>
    );
  return (
    <main>
      <h1>Hello, {info.name}</h1>
      {info.role === 'interpreter' ? (
        <Setup onReady={() => setJoined(true)} />
      ) : (
        <>
          <p>{info.role === 'deaf' ? 'The interpreter will be shown large and stay in place during the call.' : 'An interpreter joins the call and signs for the Deaf participant.'}</p>
          <button id="join" onClick={() => setJoined(true)}>
            Join the call
          </button>
        </>
      )}
    </main>
  );
}

/** The interpreter's camera setup: a preview with a frame to fill, and tips. */
function Setup({ onReady }: { onReady: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState('Asking for the camera...');

  useEffect(() => {
    let stream: MediaStream | undefined;
    let gone = false;
    navigator.mediaDevices
      .getUserMedia({ video: INTERPRETER_CAMERA, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
        const { width, height, frameRate } = s.getVideoTracks()[0].getSettings();
        setStatus(`Camera: ${width}x${height} at ${Math.round(frameRate ?? 0)} frames a second.${(frameRate ?? 0) < 24 ? ' That is low for signing: add light or close other apps that use the camera.' : ''}`);
      })
      .catch(() => setStatus('Allow the camera for this site, then reload the page.'));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <>
      <div className="framing">
        <video ref={video} autoPlay muted playsInline />
        <div className="frame" aria-hidden="true" />
      </div>
      <p id="camera-status">{status}</p>
      <ul>
        <li>Hands, face and upper body inside the frame, with room for your elbows.</li>
        <li>A plain background that contrasts with your skin and clothes.</li>
        <li>Light from the front, not from a window behind you.</li>
        <li>A wired connection if you can.</li>
      </ul>
      <button id="start" onClick={onReady}>
        Start interpreting
      </button>
    </>
  );
}
