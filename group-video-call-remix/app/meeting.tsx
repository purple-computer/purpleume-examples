// The lobby and the call, in the browser. The page's loader and action live
// in routes/meeting.tsx; the token comes from the resource route through
// getToken.
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { PurpleumeError } from '@purpleume/rtc';
import {
  RoomAudio,
  RoomProvider,
  useCamera,
  useMediaDevices,
  useMicrophone,
  useParticipants,
  useRoom,
  useRoomEvent,
  usePlaybackBlocked,
  useScreenShare,
  useTracks,
  VideoTrack,
  type ParticipantState,
} from '@purpleume/react';

import { useActiveSpeaker } from './lib/active-speaker';
import { columns, pageCount, pageOf } from './lib/layout';

type Devices = { cameraId?: string; microphoneId?: string };

/** The lobby, then the call. */
export function Meeting({ id }: { id: string }) {
  const [devices, setDevices] = useState<Devices | null>(null);
  const [note, setNote] = useState('');

  // Called to join and again when a reconnect needs a fresh token.
  const getToken = useCallback(async () => {
    const res = await fetch(`/api/meetings/${id}/token`, { method: 'POST' });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
    return answer.token as string;
  }, [id]);

  if (!devices) {
    return (
      <Lobby
        note={note}
        onJoin={(d) => {
          setNote('');
          setDevices(d);
        }}
      />
    );
  }
  return (
    <RoomProvider
      getToken={getToken}
      onError={(err) => {
        setDevices(null);
        setNote(describe(err));
      }}
      onDisconnected={(reason, err) => {
        setDevices(null);
        setNote(reason === 'client_initiated' ? 'You left the meeting.' : err ? describe(err) : `The meeting ended: ${reason}.`);
      }}
    >
      <Call devices={devices} />
      <RoomAudio />
    </RoomProvider>
  );
}

function describe(err: Error): string {
  if (err instanceof PurpleumeError && err.code === 'limit_exceeded') return 'This meeting is full for the plan of the account that runs it.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** Name, camera and microphone, with a preview, before joining. */
function Lobby({ note, onJoin }: { note: string; onJoin: (d: Devices) => void }) {
  // Posts to this route's action, which sets the attendee's cookie.
  const fetcher = useFetcher<{ joined: boolean; error?: string }>();
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [microphoneId, setMicrophoneId] = useState('');
  const [problem, setProblem] = useState('');
  const preview = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let gone = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: cameraId ? { deviceId: { exact: cameraId } } : true,
          audio: microphoneId ? { deviceId: { exact: microphoneId } } : true,
        });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        if (preview.current) preview.current.srcObject = stream;
        setProblem('');
      } catch (err) {
        setProblem(`Camera or microphone: ${(err as Error).message}. You can still join and turn them on later.`);
      }
      // Labels are filled in once the page has permission.
      const all = await navigator.mediaDevices.enumerateDevices();
      if (gone) return;
      setCameras(all.filter((d) => d.kind === 'videoinput'));
      setMicrophones(all.filter((d) => d.kind === 'audioinput'));
    })();
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cameraId, microphoneId]);

  const choice = useRef<Devices>({});
  choice.current = { cameraId: cameraId || undefined, microphoneId: microphoneId || undefined };
  useEffect(() => {
    if (fetcher.state === 'idle' && fetcher.data?.joined) onJoin(choice.current);
  }, [fetcher.state, fetcher.data, onJoin]);

  return (
    <fetcher.Form method="post" className="lobby" aria-label="Before you join">
      <h1>Join the meeting</h1>
      <video ref={preview} autoPlay playsInline muted className="mirror" />
      <label>
        Your name <input id="name" name="name" maxLength={40} required autoComplete="nickname" />
      </label>
      <label>
        Camera <DeviceSelect devices={cameras} value={cameraId} onChange={setCameraId} />
      </label>
      <label>
        Microphone <DeviceSelect devices={microphones} value={microphoneId} onChange={setMicrophoneId} />
      </label>
      <button id="join" disabled={fetcher.state !== 'idle'}>
        Join
      </button>
      {(fetcher.data?.error || problem || note) && <p role="alert">{fetcher.data?.error || problem || note}</p>}
    </fetcher.Form>
  );
}

function DeviceSelect({ devices, value, onChange }: { devices: readonly MediaDeviceInfo[]; value: string; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Default</option>
      {devices.map((d, i) => (
        <option key={d.deviceId || i} value={d.deviceId}>
          {d.label || `Device ${i + 1}`}
        </option>
      ))}
    </select>
  );
}

function Call({ devices }: { devices: Devices }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const screens = useTracks({ sources: ['screen'] });
  const camera = useCamera();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const cameras = useMediaDevices('videoinput');
  const microphones = useMediaDevices('audioinput');
  const playback = usePlaybackBlocked();
  const speaker = useActiveSpeaker(participants);
  const [page, setPage] = useState(0);
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start({ deviceId: devices.cameraId }).catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start({ deviceId: devices.microphoneId }).catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone, devices]);

  useRoomEvent('limitExceeded', (e) => setNote(e.message));

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;

  const shared = screens[0];
  const grid = pageOf(participants, page);
  return (
    <>
      {state === 'reconnecting' && (
        <p className="banner" role="status">
          Connection lost. Reconnecting...
        </p>
      )}
      {playback.blocked && <button onClick={() => void playback.resume()}>Turn on the sound</button>}
      {shared ? (
        // Presenter layout: the shared screen large, every camera in a strip.
        <div className="presenter">
          <figure className="stage" data-source="screen" data-identity={shared.participant.identity}>
            <VideoTrack track={shared.track} />
            <figcaption>{shared.participant.isLocal ? 'Your screen' : `${shared.participant.name ?? 'Someone'}'s screen`}</figcaption>
          </figure>
          <div className="strip">
            {participants.map((p) => (
              <Tile key={p.identity} participant={p} speaking={p.identity === speaker} />
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="grid" style={{ gridTemplateColumns: `repeat(${columns(grid.items.length)}, 1fr)` }}>
            {grid.items.map((p) => (
              <Tile key={p.identity} participant={p} speaking={p.identity === speaker} />
            ))}
          </div>
          {pageCount(participants.length) > 1 && (
            <p className="pages">
              <button onClick={() => setPage(grid.page - 1)} disabled={grid.page === 0}>
                Previous
              </button>{' '}
              Page {grid.page + 1} of {pageCount(participants.length)}{' '}
              <button onClick={() => setPage(grid.page + 1)} disabled={grid.page === pageCount(participants.length) - 1}>
                Next
              </button>
            </p>
          )}
        </>
      )}
      <div className="controls">
        <button id="mute" disabled={microphone.pending} onClick={() => void microphone.setMuted(!microphone.muted).catch((err: Error) => setNote(describe(err)))}>
          {microphone.muted ? 'Unmute' : 'Mute'}
        </button>
        <button id="camera" disabled={camera.pending} onClick={() => void camera.toggle().catch((err: Error) => setNote(describe(err)))}>
          {camera.enabled ? 'Stop camera' : 'Start camera'}
        </button>
        {/* The browser opens its screen picker only from a click. */}
        <button
          id="share"
          disabled={screen.pending || (shared !== undefined && !shared.participant.isLocal)}
          onClick={() => void screen.toggle().catch((err: Error) => setNote(describe(err)))}
        >
          {screen.enabled ? 'Stop sharing' : 'Share screen'}
        </button>
        {/* useMediaDevices updates when a headset or webcam is plugged in or removed. */}
        <select aria-label="Camera" onChange={(e) => void camera.start({ deviceId: e.target.value }).catch((err: Error) => setNote(describe(err)))} defaultValue="">
          <option value="" disabled>
            Camera
          </option>
          {cameras.devices.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `Camera ${i + 1}`}
            </option>
          ))}
        </select>
        <select aria-label="Microphone" onChange={(e) => void microphone.start({ deviceId: e.target.value }).catch((err: Error) => setNote(describe(err)))} defaultValue="">
          <option value="" disabled>
            Microphone
          </option>
          {microphones.devices.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `Microphone ${i + 1}`}
            </option>
          ))}
        </select>
        <button id="leave" onClick={() => void disconnect()}>
          Leave
        </button>
      </div>
      {note && <p role="alert">{note}</p>}
    </>
  );
}

const Tile = memo(function Tile({ participant: p, speaking }: { participant: ParticipantState; speaking: boolean }) {
  return (
    <figure className={speaking ? 'tile speaking' : 'tile'} data-identity={p.identity} data-speaking={speaking || undefined}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{initials(p.name)}</div>}
      <figcaption>
        <span className="quality" data-quality={p.connectionQuality} title={`Connection: ${p.connectionQuality}`} />
        {p.isLocal ? `${p.name ?? 'You'} (you)` : (p.name ?? p.identity)}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});

function initials(name: string | undefined): string {
  return (name ?? '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}
