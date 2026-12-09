// The call, in the browser: joins with the loader's token, shows a tile per
// participant and a participant list, and leaves when the component unmounts.
import { PurpleumeError, Room, type Participant, type RoomEventName, type Track } from '@purpleume/rtc';
import { useEffect, useReducer, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

// The Room changes in place. After these events the page has something new to show.
const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected'];

/** A message for a caught error, by its code. */
export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then join again.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    if (err.code === 'unauthorized' || err.code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${err.code}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Asks the resource route for a new token; the session cookie says who is asking. */
async function fetchToken(roomId: string): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: roomId }) });
  const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
  return body.token;
}

export function Call({ roomId, name, token }: { roomId: string; name: string; token: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const navigate = useNavigate();
  // The loader's token, for the first connect only.
  const firstToken = useRef(token);

  // purpleume:excerpt start
  useEffect(() => {
    // Effects run only in the browser, after hydration. In development, Strict
    // Mode runs this effect, its cleanup, and the effect again; the flag stops
    // the first run from joining.
    let left = false;
    let current: Room | undefined;
    (async () => {
      try {
        current = await Room.connect(firstToken.current, { getToken: () => fetchToken(roomId) });
        if (left) {
          await current.disconnect();
          return;
        }
        for (const event of REFRESH_ON) current.on(event, refresh);
        current.on('disconnected', ({ reason, error: err }) => {
          if (left) return;
          setRoom(null);
          setEnded(err ? `${reason} (${describe(err)})` : reason);
        });
        setRoom(current);
        await current.localParticipant.publishCamera();
        await current.localParticipant.publishMicrophone();
        refresh();
      } catch (err) {
        if (left) return;
        setEnded(describe(err));
        await current?.disconnect();
      }
    })();
    // A client-side navigation unmounts the component: leave the room then.
    return () => {
      left = true;
      void current?.disconnect();
    };
  }, [roomId]);
  // purpleume:excerpt end

  if (ended) {
    return (
      <p className="status">
        Left the room: {ended}. <a href={`/?room=${roomId}`}>Back to the lobby</a>
      </p>
    );
  }
  if (!room) return <p className="status">Connecting to {roomId}...</p>;

  const me = room.localParticipant;
  const mic = me.getPublication('microphone');
  const cam = me.getPublication('camera');
  const screen = me.getPublication('screen');
  const everyone: Participant[] = [me, ...room.remoteParticipants.values()];

  // Mute keeps the track published and sends nothing; the indicator stays on.
  // setMuted fails with `forbidden` while the server has muted the track.
  const toggle = (source: 'microphone' | 'camera', muted: boolean) =>
    me.setMuted(source, muted).then(refresh, (err: unknown) => setError(describe(err)));

  async function toggleScreen() {
    try {
      // Straight from the click: browsers open the picker only then.
      if (screen) await me.unpublish('screen');
      else await me.publishScreen();
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'device_permission_denied')) setError(describe(err));
    }
    refresh();
  }

  async function leave() {
    await room?.disconnect();
    await navigate(`/?room=${roomId}`);
  }

  return (
    <>
      <div className="controls">
        <button id="mute" type="button" onClick={() => void toggle('microphone', !mic?.muted)} disabled={!mic}>
          {mic?.muted ? 'Unmute' : 'Mute'}
        </button>
        <button id="camera" type="button" onClick={() => void toggle('camera', !cam?.muted)} disabled={!cam}>
          {cam?.muted ? 'Camera on' : 'Camera off'}
        </button>
        <button id="screen" type="button" onClick={() => void toggleScreen()}>
          {screen ? 'Stop sharing' : 'Share screen'}
        </button>
        <button id="leave" type="button" className="secondary" onClick={() => void leave()}>
          Leave
        </button>
      </div>
      {room.state === 'reconnecting' ? <p className="banner">Reconnecting...</p> : <p className="status">In room {roomId}</p>}
      {error && <p className="error">{error}</p>}
      <div className="call">
        <div className="grid">
          {everyone.map((p) => (
            <Tile key={p.identity} participant={p} label={p.isLocal ? `${name} (you)` : (p.name ?? p.identity)} />
          ))}
        </div>
        <ul className="people" aria-label="In this room">
          {everyone.map((p) => (
            <li key={p.identity}>
              {p.isLocal ? `${name} (you)` : (p.name ?? p.identity)}
              {p.getPublication('microphone')?.muted && ' (muted)'}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Tile({ participant, label }: { participant: Participant; label: string }) {
  const camera = participant.getPublication('camera')?.track;
  const screen = participant.getPublication('screen')?.track;
  const microphone = participant.getPublication('microphone');
  return (
    <>
      <div className={microphone?.muted ? 'tile muted' : 'tile'} data-identity={participant.identity}>
        {camera && <Media track={camera} />}
        {/* You do not hear yourself. */}
        {!participant.isLocal && microphone?.track && <Media track={microphone.track} />}
        <span className="name">{label}</span>
      </div>
      {screen && (
        <div className="tile">
          <Media track={screen} />
          <span className="name">{label}: screen</span>
        </div>
      )}
    </>
  );
}

function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return track.kind === 'video' ? <video ref={ref} playsInline /> : <audio ref={ref} hidden />;
}
