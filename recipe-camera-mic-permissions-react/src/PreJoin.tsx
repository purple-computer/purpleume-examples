import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { advice, checkDevices, joinLabel, readPermission, stopStream, type CheckResult } from './devices';
import type { Choice } from './session';

type Phase = 'idle' | 'checking' | 'done';

/**
 * The screen before the call: a Check devices button (the browser prompt
 * follows a click, not the page load), the outcome per device with what to
 * do, a preview and a level meter, and a join button for what works.
 */
export function PreJoin({ onJoin, busy }: { onJoin: (room: string, name: string, choice: Choice) => void; busy: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<CheckResult | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  const check = useCallback(async () => {
    if (!supported) return;
    stopStream(streamRef.current);
    streamRef.current = null;
    setPhase('checking');
    const r = await checkDevices(navigator.mediaDevices);
    streamRef.current = r.stream;
    setResult(r);
    setPhase('done');
  }, [supported]);

  // Allowed on an earlier visit: no prompt will appear, so check at once.
  useEffect(() => {
    let live = true;
    void Promise.all([readPermission('camera'), readPermission('microphone')]).then(([c, m]) => {
      if (live && c === 'granted' && m === 'granted') void check();
    });
    return () => {
      live = false;
    };
  }, [check]);

  // A device was plugged in or removed: check again while something is missing or busy.
  const waiting = result !== null && (['missing', 'busy'] as const).some((s) => result.camera === s || result.microphone === s);
  useEffect(() => {
    if (!waiting || !supported) return;
    const md = navigator.mediaDevices;
    const again = () => void check();
    md.addEventListener('devicechange', again);
    return () => md.removeEventListener('devicechange', again);
  }, [waiting, supported, check]);

  // Release the devices when this screen goes away.
  useEffect(() => () => stopStream(streamRef.current), []);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!result) return;
    const form = new FormData(e.currentTarget);
    // The SDK captures again for the call; the test capture is released first.
    stopStream(streamRef.current);
    streamRef.current = null;
    onJoin(String(form.get('room')), String(form.get('name')), {
      camera: result.camera === 'ok',
      microphone: result.microphone === 'ok',
    });
  }

  if (!supported) {
    return (
      <p role="alert">
        This browser offers no camera or microphone here. Open the page on <code>https://</code> or on <code>localhost</code>, in a
        current browser.
      </p>
    );
  }

  return (
    <section className="prejoin">
      <div className="preview">
        {result?.camera === 'ok' ? <Preview stream={result.stream} /> : <div className="off">No preview</div>}
        {result?.microphone === 'ok' && <LevelMeter stream={result.stream} />}
      </div>
      <div>
        <p>
          <button type="button" onClick={() => void check()} disabled={phase === 'checking'}>
            {phase === 'idle' ? 'Check devices' : 'Check again'}
          </button>
        </p>
        {phase === 'checking' && <p role="status">Waiting for the browser... Choose Allow in its prompt.</p>}
        {result && (
          <ul className="checks">
            {(['camera', 'microphone'] as const).map((d) => (
              <li key={d} data-device={d} data-status={result[d]}>
                <strong>{d === 'camera' ? 'Camera' : 'Microphone'}:</strong>{' '}
                {result[d] === 'ok' ? 'ready' : advice(d, result[d])}
              </li>
            ))}
          </ul>
        )}
        {result && (
          <form onSubmit={onSubmit}>
            <label>
              Room <input name="room" required defaultValue="permissions-demo" />
            </label>
            <label>
              Your name <input name="name" required maxLength={40} />
            </label>
            <button disabled={busy}>{joinLabel(result)}</button>
          </form>
        )}
      </div>
    </section>
  );
}

function Preview({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className="mirror" />;
}

/** A bar that follows the microphone level, drawn without React re-renders. */
function LevelMeter({ stream }: { stream: MediaStream | null }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const audio = stream?.getAudioTracks()[0];
    if (!audio || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(new MediaStream([audio])).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let frame = 0;
    const draw = () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const level = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      if (bar.current) bar.current.style.width = `${Math.round(level * 100)}%`;
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      void ctx.close();
    };
  }, [stream]);
  return (
    <div className="meter" aria-label="Microphone level">
      <div ref={bar} />
    </div>
  );
}
