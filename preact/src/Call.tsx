// The call view. The Web SDK is the largest part of the page, so it is loaded
// here, with import(), when the visitor presses Join: the name screen does
// not wait for it.
import { useSignal, type Signal } from '@preact/signals';
import type { Participant, Room, Track } from '@purpleume/rtc';
import { useEffect, useRef } from 'preact/hooks';

import { describeError, layoutFor } from './helpers.ts';

interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
}

type Status = 'connecting' | 'connected' | 'reconnecting' | 'ended';

/** A <video> or <audio> that shows one track while it is mounted. */
function Media({ track, kind }: { track: Track | undefined; kind: 'video' | 'audio' }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!track || !el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  return kind === 'video' ? <video ref={ref} /> : <audio ref={ref} hidden />;
}

/** A toggle that reads one signal: only this button re-renders when it changes. */
function Toggle({ id, on, labels, onClick, disabled }: { id: string; on: Signal<boolean>; labels: [string, string]; onClick: () => void; disabled: Signal<boolean> }) {
  return (
    <button id={id} type="button" disabled={disabled.value} onClick={onClick}>
      {on.value ? labels[1] : labels[0]}
    </button>
  );
}

export function Call({ room: roomName, name, onLeave }: { room: string; name: string; onLeave: (reason: string) => void }) {
  const status = useSignal<Status>('connecting');
  const error = useSignal('');
  const tiles = useSignal<Tile[]>([]);
  const micMuted = useSignal(false);
  const cameraOff = useSignal(false);
  const blocked = useSignal(false);
  const notReady = useSignal(true);
  const roomRef = useRef<Room | null>(null);

  useEffect(() => {
    let room: Room | null = null;
    let cancelled = false;
    let seat: string | undefined;
    const getToken = async (): Promise<string> => {
      const res = await fetch('/api/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ room: roomName, name, seat }),
      });
      const body = (await res.json().catch(() => ({}))) as { token?: string; seat?: string; error?: string };
      if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
      seat = body.seat;
      return body.token;
    };
    const refresh = () => {
      if (!room) return;
      const me = room.localParticipant;
      const tileOf = (p: Participant, label?: string): Tile => ({
        identity: p.identity,
        name: label ?? p.name ?? p.identity,
        isLocal: p.isLocal,
        camera: p.getPublication('camera')?.track,
        microphone: p.isLocal ? undefined : p.getPublication('microphone')?.track,
      });
      tiles.value = [tileOf(me, `${name} (you)`), ...[...room.remoteParticipants.values()].map((p) => tileOf(p))];
      micMuted.value = me.getPublication('microphone')?.muted ?? false;
      cameraOff.value = me.getPublication('camera')?.muted ?? false;
    };

    // purpleume:excerpt start
    (async () => {
      try {
        const { Room } = await import('@purpleume/rtc');
        const r = await Room.connect(await getToken(), { getToken });
        if (cancelled) return void r.disconnect();
        room = roomRef.current = r;
        for (const ev of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) r.on(ev, refresh);
        // Mobile Safari and others refuse to play sound before a tap.
        r.on('playbackBlocked', () => (blocked.value = true));
        r.on('reconnecting', () => (status.value = 'reconnecting'));
        r.on('reconnected', () => (status.value = 'connected'));
        r.on('disconnected', ({ reason, error: err }) => {
          status.value = 'ended';
          notReady.value = true;
          if (err) error.value = describeError(err);
          tiles.value = [];
          roomRef.current = null;
          if (reason !== 'client_initiated') onLeave(reason);
        });
        status.value = 'connected';
        notReady.value = false;
        refresh();
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
        refresh();
      } catch (err) {
        error.value = describeError(err);
        status.value = 'ended';
        await room?.disconnect();
      }
    })();
    // purpleume:excerpt end
    // Unmounting the view (Leave, or the page closing) leaves the room.
    const onHide = () => void room?.disconnect();
    addEventListener('pagehide', onHide);
    return () => {
      cancelled = true;
      removeEventListener('pagehide', onHide);
      void room?.disconnect();
    };
  }, [roomName, name]);

  const toggle = (source: 'camera' | 'microphone', state: Signal<boolean>) => async () => {
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.localParticipant.setMuted(source, !state.value);
      state.value = !state.value;
    } catch (err) {
      error.value = describeError(err); // forbidden: the server muted it
    }
  };

  const layout = layoutFor(tiles.value.length);
  return (
    <>
      <div class="controls">
        <Toggle id="mute" on={micMuted} labels={['Mute', 'Unmute']} onClick={toggle('microphone', micMuted)} disabled={notReady} />
        <Toggle id="camera" on={cameraOff} labels={['Camera off', 'Camera on']} onClick={toggle('camera', cameraOff)} disabled={notReady} />
        <button id="leave" type="button" class="secondary" onClick={() => void roomRef.current?.disconnect().then(() => onLeave(''))}>
          Leave
        </button>
      </div>
      {blocked.value && (
        <p class="banner">
          The browser held back the sound.{' '}
          <button
            id="play"
            type="button"
            onClick={() => {
              // Straight from the click: browsers allow playback only inside the gesture.
              void roomRef.current?.resumePlayback().then(() => (blocked.value = (roomRef.current?.playbackBlockedElements.length ?? 0) > 0));
            }}
          >
            Play sound
          </button>
        </p>
      )}
      {status.value === 'reconnecting' && <p class="banner">Reconnecting...</p>}
      <p id="status" class="status">
        {status.value === 'connecting' ? `Connecting to ${roomName}...` : status.value === 'ended' ? 'Left the room.' : `In room ${roomName}`}
      </p>
      {error.value && <p class="error">{error.value}</p>}
      <div class={`stage ${layout}`}>
        {tiles.value.map((t) => (
          <div key={t.identity} class={`tile${t.isLocal ? ' self' : ''}`} data-identity={t.identity}>
            <Media track={t.camera} kind="video" />
            {!t.isLocal && <Media track={t.microphone} kind="audio" />}
            <span class="name">{t.name}</span>
          </div>
        ))}
      </div>
    </>
  );
}

