import { useEffect, useRef, useState } from 'react';
import { listRegions, measureRtt } from '@purpleume/rtc/rtt';

import { describe } from './describe';
import { bestRegion, HEARD, levelOf, verdictFor, warnings, type CheckState, type RegionResult } from './checks';

export interface Devices {
  readonly cameraId: string | undefined;
  readonly microphoneId: string | undefined;
}

/** Measures the round trip from this browser to each purpleUMe region. Needs no token and is not billed. */
export async function measureRegions(signal?: AbortSignal): Promise<RegionResult[]> {
  // purpleume:excerpt start
  const regions = (await listRegions({ signal })).filter((r) => r.status === 'available' || r.status === 'degraded');
  return Promise.all(
    regions.map(async (region): Promise<RegionResult> => {
      try {
        // One warm-up request, then five timed ones on the kept-alive connection.
        const { rttMs, jitterMs } = await measureRtt({ pingUrl: region.pingUrl }, { samples: 5, signal });
        return { id: region.id, name: region.name, rttMs, jitterMs };
      } catch (err) {
        return { id: region.id, name: region.name, error: describe(err as Error) };
      }
    }),
  );
  // purpleume:excerpt end
}

/** Camera preview, microphone meter and network test. Reports the result and the chosen devices. */
export function Precheck({ onState, onDevices }: { onState: (s: CheckState) => void; onDevices: (d: Devices) => void }) {
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState<string>();
  const [microphoneId, setMicrophoneId] = useState<string>();
  const [camera, setCamera] = useState<CheckState['camera']>('pending');
  const [microphone, setMicrophone] = useState<CheckState['microphone']>('pending');
  const [cameraError, setCameraError] = useState('');
  const [microphoneError, setMicrophoneError] = useState('');
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const [regions, setRegions] = useState<RegionResult[] | null>(null);
  const [networkError, setNetworkError] = useState('');
  const [round, setRound] = useState(0);
  const video = useRef<HTMLVideoElement>(null);

  // The camera preview. The SDK captures again when the call starts, so this
  // stream is stopped when the check is left.
  useEffect(() => {
    let stream: MediaStream | undefined;
    let on = true;
    setCamera('pending');
    navigator.mediaDevices
      .getUserMedia({ video: cameraId ? { deviceId: { exact: cameraId } } : true })
      .then(async (s) => {
        if (!on) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
        setCamera('ok');
        setCameraError('');
        // Device names are empty until the browser has been allowed a device.
        const all = await navigator.mediaDevices.enumerateDevices();
        setCameras(all.filter((d) => d.kind === 'videoinput' && d.deviceId));
        setMicrophones(all.filter((d) => d.kind === 'audioinput' && d.deviceId));
      })
      .catch((e: Error) => {
        if (!on) return;
        setCamera('failed');
        setCameraError(`${e.name}: ${e.message}`);
      });
    return () => {
      on = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cameraId]);

  // The microphone meter: an AnalyserNode, read once per animation frame.
  useEffect(() => {
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let frame = 0;
    let on = true;
    setMicrophone('pending');
    setHeard(false);
    navigator.mediaDevices
      .getUserMedia({ audio: microphoneId ? { deviceId: { exact: microphoneId } } : true })
      .then((s) => {
        if (!on) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(s).connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        setMicrophone('ok');
        setMicrophoneError('');
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          const l = levelOf(buf);
          setLevel(l);
          if (l > HEARD) setHeard(true);
          frame = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch((e: Error) => {
        if (!on) return;
        setMicrophone('failed');
        setMicrophoneError(`${e.name}: ${e.message}`);
      });
    return () => {
      on = false;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
      void context?.close();
    };
  }, [microphoneId]);

  // The network test, again on Test again.
  useEffect(() => {
    const ctl = new AbortController();
    setRegions(null);
    setNetworkError('');
    measureRegions(ctl.signal).then(setRegions, (err: Error) => {
      if (!ctl.signal.aborted) setNetworkError(describe(err));
    });
    return () => ctl.abort();
  }, [round]);

  const best = regions ? bestRegion(regions) : undefined;
  const network: CheckState['network'] = networkError || (regions && !best) ? 'failed' : best ? verdictFor(best.rttMs!, best.jitterMs!) : 'pending';
  const state: CheckState = { camera, microphone, heard, network };
  useEffect(() => onState(state), [camera, microphone, heard, network]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onDevices({ cameraId, microphoneId }), [cameraId, microphoneId, onDevices]);

  return (
    <div className="precheck">
      <section>
        <h2>Camera {mark(camera)}</h2>
        <video ref={video} autoPlay playsInline muted className="preview" />
        {cameraError && <p role="alert">{cameraError}</p>}
        <select aria-label="Camera" value={cameraId ?? ''} onChange={(e) => setCameraId(e.target.value || undefined)}>
          <option value="">Default camera</option>
          {cameras.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Camera ${i + 1}`}
            </option>
          ))}
        </select>
      </section>
      <section>
        <h2>Microphone {mark(microphone)}</h2>
        <meter aria-label="Microphone level" min={0} max={0.3} value={level} />
        <p className="hint">{heard ? 'Sound picked up.' : 'Say something: the bar should move.'}</p>
        {microphoneError && <p role="alert">{microphoneError}</p>}
        <select aria-label="Microphone" value={microphoneId ?? ''} onChange={(e) => setMicrophoneId(e.target.value || undefined)}>
          <option value="">Default microphone</option>
          {microphones.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Microphone ${i + 1}`}
            </option>
          ))}
        </select>
      </section>
      <section>
        <h2>Network {network === 'pending' ? '...' : network === 'failed' ? 'failed' : network}</h2>
        {networkError && <p role="alert">{networkError}</p>}
        {regions === null && !networkError ? (
          <p role="status">Measuring the round trip to purpleUMe...</p>
        ) : (
          <table className="regions">
            <thead>
              <tr>
                <th>Region</th>
                <th>Round trip</th>
                <th>Jitter</th>
              </tr>
            </thead>
            <tbody>
              {(regions ?? []).map((r) => (
                <tr key={r.id} data-region={r.id}>
                  <td>{r.name}</td>
                  <td>{r.rttMs !== undefined ? `${Math.round(r.rttMs)} ms` : (r.error ?? '-')}</td>
                  <td>{r.jitterMs !== undefined ? `${Math.round(r.jitterMs)} ms` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <button type="button" onClick={() => setRound((n) => n + 1)} disabled={regions === null && !networkError}>
          Test again
        </button>
      </section>
      <ul className="warnings">
        {warnings(state).map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

function mark(s: 'pending' | 'ok' | 'failed'): string {
  return s === 'ok' ? 'ok' : s === 'failed' ? 'failed' : '...';
}
