'use client';

import QRCode from 'qrcode';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMediaDevices, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, useRoomStats, VideoTrack, type ParticipantState } from '@purpleume/react';
import { listRegions, measureRtt } from '@purpleume/rtc/rtt';

import { appliedProcessing, captureOptions, HANDS_IDENTITY, layout, MIC_KEY, MUSIC_MODE_KEY, rttAdvice, statsLine } from '@/lib/music';

type Role = 'teacher' | 'student';

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export function LessonRoom({ id, role }: { id: string; role: Role }) {
  const [key, setKey] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('');
  const [musicMode, setMusicMode] = useState(false);
  const [micId, setMicId] = useState('');

  useEffect(() => {
    setKey(new URLSearchParams(location.hash.slice(1)).get('k'));
    setMusicMode(localStorage.getItem(MUSIC_MODE_KEY) === 'on');
    setMicId(localStorage.getItem(MIC_KEY) ?? '');
  }, []);

  const chooseMusicMode = (on: boolean) => {
    setMusicMode(on);
    localStorage.setItem(MUSIC_MODE_KEY, on ? 'on' : 'off');
  };
  const chooseMic = (deviceId: string) => {
    setMicId(deviceId);
    localStorage.setItem(MIC_KEY, deviceId);
  };

  const getToken = useMemo(() => async () => (await post<{ token: string }>(`/api/lessons/${id}/token`, { role, key })).token, [id, role, key]);

  if (role === 'student' && !key) return <p>Open the link exactly as your teacher sent it.</p>;
  return (
    <div className="stage">
      <div>
        {joined ? (
          <RoomProvider getToken={getToken} onError={(e) => (setJoined(false), setStatus(e.message))} onDisconnected={(r) => (setJoined(false), setStatus(`Left: ${r}`))}>
            <Lesson role={role} musicMode={musicMode} micId={micId} onMicGone={() => chooseMic('')} />
            <RoomAudio />
          </RoomProvider>
        ) : (
          <section>
            <ConnectionCheck />
            <button id="join" onClick={() => setJoined(true)}>
              Join the lesson
            </button>
            <p role="status" id="status">
              {status}
            </p>
          </section>
        )}
      </div>
      <aside>
        <SoundSetup musicMode={musicMode} onMusicMode={chooseMusicMode} micId={micId} onMic={chooseMic} />
        {role === 'teacher' && <PhonePanel id={id} />}
      </aside>
    </div>
  );
}

/** The microphones of this computer, kept up to date when one is plugged in or out. */
function useMicrophones(): { mics: MediaDeviceInfo[]; refresh: () => void } {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const refresh = useCallback(() => {
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((all) => setMics(all.filter((d) => d.kind === 'audioinput' && d.deviceId !== '')))
      .catch(() => {});
  }, []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, [refresh]);
  return { mics, refresh };
}

function SoundSetup(props: { musicMode: boolean; onMusicMode: (on: boolean) => void; micId: string; onMic: (id: string) => void }) {
  const { mics, refresh } = useMicrophones();
  const [headphones, setHeadphones] = useState(false);
  // Labels stay empty until the page may use a microphone: ask once.
  const allow = () =>
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => (s.getTracks().forEach((t) => t.stop()), refresh()))
      .catch(() => {});
  return (
    <section className="panel" id="sound-setup">
      <h2>Sound</h2>
      <label>
        Microphone
        <select id="mic-select" value={props.micId} onChange={(e) => props.onMic(e.target.value)}>
          <option value="">Default</option>
          {mics.map((m, i) => (
            <option key={m.deviceId} value={m.deviceId}>
              {m.label || `Microphone ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
      {mics.some((m) => !m.label) && <button onClick={allow}>Show microphone names</button>}
      <p className="notice">Music mode turns off the browser&apos;s echo cancellation, noise suppression and automatic volume, which cut held notes and quiet passages. Without echo cancellation your speakers come back through the microphone: wear headphones.</p>
      {!props.musicMode && (
        <label className="inline">
          <input id="headphones" type="checkbox" checked={headphones} onChange={(e) => setHeadphones(e.target.checked)} /> I am wearing headphones
        </label>
      )}
      <label className="inline">
        <input id="music-mode" type="checkbox" checked={props.musicMode} disabled={!props.musicMode && !headphones} onChange={(e) => props.onMusicMode(e.target.checked)} /> Music mode
      </label>
    </section>
  );
}

type Measured = { name: string; rttMs: number; jitterMs: number };

// Two numbers: to the nearest connection point (an edge), which is your own
// line, and to the region, where the room lives and where the other person's
// sound comes from. The advice goes by the second.
function ConnectionCheck() {
  const [result, setResult] = useState<{ edge?: Measured; region: Measured } | null>(null);
  const [error, setError] = useState('');
  const run = useCallback(async () => {
    setError('');
    setResult(null);
    try {
      const region = (await listRegions()).find((r) => r.status === 'available' || r.status === 'degraded');
      if (!region) throw new Error('no region is available right now');
      const measure = async (t: { name: string; pingUrl: string }) => ({ name: t.name, ...(await measureRtt({ pingUrl: t.pingUrl }, { samples: 3 })) });
      const [home, ...edges] = await Promise.all([measure(region), ...region.edges.map((e) => measure(e).catch(() => null))]);
      const edge = edges.filter((e): e is NonNullable<typeof e> => e !== null).sort((a, b) => a.rttMs - b.rttMs)[0];
      setResult({ edge, region: home });
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => void run(), [run]);
  const advice = result && rttAdvice(result.region.rttMs);
  const ms = (m: Measured) => `${Math.round(m.rttMs)} ms (varies by ${Math.round(m.jitterMs)} ms)`;
  return (
    <section className="panel" id="connection-check">
      <h2>Connection</h2>
      {advice ? (
        <p className={advice.level} id="rtt">
          {result.edge && `Nearest connection point, ${result.edge.name}: ${ms(result.edge)}. `}
          Round trip to the region where the room lives ({result.region.name}): {ms(result.region)}. {advice.text}
        </p>
      ) : (
        <p>{error ? `Could not measure: ${error}` : 'Measuring...'}</p>
      )}
      <button onClick={() => void run()}>Measure again</button>
    </section>
  );
}

function PhonePanel({ id }: { id: string }) {
  const [link, setLink] = useState('');
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  async function make() {
    try {
      const { phoneLink } = await post<{ phoneLink: string }>(`/api/lessons/${id}/phone`, {});
      const url = `${location.origin}${phoneLink}`;
      setLink(url);
      setQr(await QRCode.toDataURL(url, { margin: 1, width: 384 }));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <section className="panel" id="phone-panel">
      <h2>Hands camera</h2>
      <p>Put a phone on a stand above your hands and scan the code with it. It joins as a second camera, without sound.</p>
      <button id="phone-code" onClick={make}>
        Show the code
      </button>
      {error && <p role="alert">{error}</p>}
      {qr && (
        <>
          <img className="qr" src={qr} alt="QR code for the phone" />
          <p className="link" id="phone-link">
            {link}
          </p>
        </>
      )}
    </section>
  );
}

function Lesson({ role, musicMode, micId, onMicGone }: { role: Role; musicMode: boolean; micId: string; onMicGone: () => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const stats = useRoomStats(2000);
  const devices = useMediaDevices('audioinput');
  const [swapped, setSwapped] = useState(false);
  const [applied, setApplied] = useState('');
  const startRef = useRef(microphone.start);
  startRef.current = microphone.start;

  useEffect(() => {
    if (state === 'connected') camera.start().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state === 'connected']);

  // purpleume:excerpt start
  // Capture the microphone for an instrument. start() with options replaces
  // the capture, so a change of Music mode or of microphone during the
  // lesson takes effect at once, on the same published track.
  useEffect(() => {
    if (state !== 'connected') return;
    startRef
      .current(captureOptions(musicMode, micId || undefined))
      .then((publication) => {
        // Browsers may keep a setting on (some do for Bluetooth headsets):
        // show what was applied, not what was asked for.
        setApplied(appliedProcessing(publication.track.mediaStreamTrack.getSettings()));
      })
      .catch((err: Error) => setApplied(`Microphone not available: ${err.message}`));
  }, [state, musicMode, micId]);

  // An audio interface or USB microphone plugged in or out: list again, and
  // fall back to the default microphone when the chosen one is gone.
  useRoomEvent('devicesChanged', () => devices.refresh());
  useEffect(() => {
    if (micId && devices.devices.length > 0 && !devices.devices.some((d) => d.deviceId === micId)) onMicGone();
  }, [devices.devices, micId, onMicGone]);
  // purpleume:excerpt end

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  const { large, small } = layout(role, participants, HANDS_IDENTITY, swapped);
  return (
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <button onClick={() => void microphone.toggle()}>{microphone.enabled ? 'Mute' : 'Unmute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
        {role === 'student' && (
          <button id="swap" onClick={() => setSwapped((s) => !s)}>
            Swap hands and face
          </button>
        )}
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        {state === 'reconnecting' && <span>Reconnecting...</span>}
      </p>
      <div className="stage">
        {large ? <Tile p={large} size="large" /> : <p>Waiting for {role === 'student' ? 'your teacher' : 'the student'}...</p>}
        <div className="small">
          {small.map((p) => (
            <Tile key={p.identity} p={p} size="small" />
          ))}
        </div>
      </div>
      <p>
        Microphone ({musicMode ? 'Music mode' : 'voice'}): <span id="mic-settings">{applied}</span>
      </p>
      <p>
        Connection: <span id="stats">{stats ? statsLine(stats) : '-'}</span>
      </p>
    </section>
  );
}

function Tile({ p, size }: { p: ParticipantState; size: 'large' | 'small' }) {
  return (
    <figure className={`tile ${size}`} data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.name ?? p.identity} {p.isLocal ? '(you)' : ''}
      </figcaption>
    </figure>
  );
}
