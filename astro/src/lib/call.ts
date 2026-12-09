// The call island's code: it runs only in the browser, from the <script> of
// src/components/Call.astro. Nothing here runs at build time or on the server.
import { PurpleumeError, Room, type Participant } from '@purpleume/rtc';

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

/** The elements of the island, found once by data attributes. */
export interface Ui {
  root: HTMLElement;
  form: HTMLFormElement;
  name: HTMLInputElement;
  status: HTMLElement;
  error: HTMLElement;
  grid: HTMLElement;
  mute: HTMLButtonElement;
  camera: HTMLButtonElement;
  leave: HTMLButtonElement;
}

/** The tile of one participant, created the first time and updated after. */
export function renderTile(grid: HTMLElement, p: Participant, label: string): HTMLElement {
  let tile = grid.querySelector<HTMLElement>(`[data-identity="${CSS.escape(p.identity)}"]`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.identity = p.identity;
    tile.innerHTML = '<video></video><audio hidden></audio><span class="name"></span>';
    grid.append(tile);
  }
  tile.querySelector('.name')!.textContent = label;
  const video = tile.querySelector('video')!;
  const audio = tile.querySelector('audio')!;
  const camera = p.getPublication('camera')?.track;
  const mic = p.getPublication('microphone');
  // attach() of the same element twice does nothing, so this can run on every event.
  if (camera) camera.attach(video);
  if (mic?.track && !p.isLocal) mic.track.attach(audio); // your own sound is not played back
  tile.classList.toggle('muted', mic?.muted ?? false);
  return tile;
}

export function startCall(ui: Ui, roomName: string): void {
  let room: Room | undefined;
  let seat: string | undefined;

  const getToken = async (): Promise<string> => {
    const res = await fetch('/api/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room: roomName, name: ui.name.value, seat }),
    });
    const body = (await res.json().catch(() => ({}))) as { token?: string; seat?: string; error?: string };
    if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
    seat = body.seat;
    return body.token;
  };

  const refresh = () => {
    if (!room) return;
    const people = [room.localParticipant, ...room.remoteParticipants.values()];
    for (const p of people) renderTile(ui.grid, p, p.isLocal ? `${ui.name.value} (you)` : (p.name ?? p.identity));
    // Tiles of people who left.
    for (const tile of ui.grid.querySelectorAll<HTMLElement>('.tile')) {
      if (!people.some((p) => p.identity === tile.dataset.identity)) tile.remove();
    }
    ui.mute.textContent = room.localParticipant.getPublication('microphone')?.muted ? 'Unmute' : 'Mute';
    ui.camera.textContent = room.localParticipant.getPublication('camera')?.muted ? 'Camera on' : 'Camera off';
  };

  const setInCall = (on: boolean) => {
    ui.form.hidden = on;
    for (const b of [ui.mute, ui.camera, ui.leave]) b.hidden = !on;
  };

  ui.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (room) return;
    ui.error.textContent = '';
    ui.status.textContent = `Connecting to ${roomName}...`;
    setInCall(true);
    // purpleume:excerpt start
    try {
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const r = await Room.connect(await getToken(), { getToken });
      room = r;
      for (const ev of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
        r.on(ev, refresh);
      }
      r.on('reconnecting', () => (ui.status.textContent = 'Reconnecting...'));
      r.on('reconnected', () => (ui.status.textContent = `In room ${roomName}`));
      r.on('disconnected', ({ reason, error }) => {
        room = undefined;
        ui.grid.replaceChildren();
        ui.status.textContent = `Left the room: ${reason}.`;
        if (error) ui.error.textContent = describe(error);
        setInCall(false);
      });
      ui.status.textContent = `In room ${roomName}`;
      refresh();
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      refresh();
    } catch (err) {
      ui.error.textContent = describe(err);
      ui.status.textContent = '';
      await room?.disconnect();
      setInCall(false);
    }
    // purpleume:excerpt end
  });

  const toggle = (source: 'camera' | 'microphone') => async () => {
    const pub = room?.localParticipant.getPublication(source);
    if (!room || !pub) return;
    await room.localParticipant.setMuted(source, !pub.muted).catch((err: unknown) => (ui.error.textContent = describe(err)));
    refresh();
  };
  ui.mute.addEventListener('click', toggle('microphone'));
  ui.camera.addEventListener('click', toggle('camera'));
  ui.leave.addEventListener('click', () => void room?.disconnect());
  // Closing the tab or following a link leaves the room at once.
  addEventListener('pagehide', () => void room?.disconnect());
}
