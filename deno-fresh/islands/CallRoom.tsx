// The call: the only part of the app that runs in the browser. It asks the
// server for a token, joins the room, publishes the camera and microphone,
// and shows a tile for each person's video.
import { useEffect, useRef, useState } from 'preact/hooks';
import { PurpleumeError, Room } from '@purpleume/rtc';

type Props = { room: string; name: string };

/** The token route checks the session cookie, so this works for reconnects too. */
async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `/api/token: HTTP ${res.status}`);
  return data.token;
}

export default function CallRoom(props: Props) {
  const grid = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('Connecting...');
  const [room, setRoom] = useState<Room>();
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    let current: Room | undefined;
    let cancelled = false;
    const tileFor = (identity: string, label: string): HTMLElement => {
      let tile = grid.current!.querySelector<HTMLElement>(`[data-identity="${CSS.escape(identity)}"]`);
      if (!tile) {
        tile = document.createElement('div');
        tile.className = 'tile';
        tile.dataset.identity = identity;
        const span = document.createElement('span');
        span.textContent = label;
        tile.append(span);
        grid.current!.append(tile);
      }
      return tile;
    };

    // purpleume:excerpt start
    (async () => {
      try {
        // With getToken, the SDK asks the server for a new token when it reconnects.
        const r = await Room.connect(await getToken(), { getToken });
        if (cancelled) return r.disconnect();
        current = r;
        setRoom(r);
        r.on('trackSubscribed', ({ participant, track }) => {
          const el = track.attach();
          if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(el);
          else {
            el.hidden = true;
            grid.current!.append(el);
          }
        });
        r.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
        r.on('participantLeft', ({ participant }) => {
          grid.current?.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
        });
        r.on('reconnecting', () => setStatus('Reconnecting...'));
        r.on('reconnected', () => setStatus(`In room ${r.name}`));
        r.on('disconnected', ({ reason }) => setStatus(`Left the room: ${reason}`));
        r.on('playbackBlocked', () => setBlocked(true));
        setStatus(`In room ${r.name}`);
        const camera = await r.localParticipant.publishCamera();
        tileFor(r.localParticipant.identity, `${props.name} (you)`).prepend(camera.track.attach());
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        await current?.disconnect();
        setStatus(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error).message ?? err));
      }
    })();
    // purpleume:excerpt end

    return () => {
      cancelled = true;
      current?.disconnect();
    };
  }, [props.room]);

  return (
    <div>
      <div class='controls'>
        <button type='button' class='secondary' onClick={() => room?.disconnect()}>Leave</button>
        {blocked && (
          <button
            type='button'
            class='secondary'
            onClick={async () => {
              await room?.resumePlayback();
              setBlocked((room?.playbackBlockedElements.length ?? 0) > 0);
            }}
          >
            Play sound
          </button>
        )}
        <a href='/'>Another room</a>
      </div>
      <p id='status' role='status'>{status}</p>
      <div class='grid' id='grid' ref={grid} />
    </div>
  );
}
