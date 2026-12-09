// The whole page: join, show everyone, mute, share the screen, pick devices,
// leave. Plain DOM and addEventListener; the SDK's types do the rest.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { describe } from './errors.ts';
import { Tiles, keyOf } from './tiles.ts';
import './style.css';

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing from index.html`);
  return found as T;
}

const form = el<HTMLFormElement>('join-form');
const roomInput = el<HTMLInputElement>('room');
const nameInput = el<HTMLInputElement>('name');
const joinButton = el<HTMLButtonElement>('join');
const controls = el<HTMLDivElement>('controls');
const muteButton = el<HTMLButtonElement>('mute');
const cameraButton = el<HTMLButtonElement>('camera');
const screenButton = el<HTMLButtonElement>('screen');
const cameraSelect = el<HTMLSelectElement>('camera-device');
const micSelect = el<HTMLSelectElement>('mic-device');
const leaveButton = el<HTMLButtonElement>('leave');
const unmuteButton = el<HTMLButtonElement>('unmute');
const status = el<HTMLParagraphElement>('status');
const tiles = new Tiles(el('grid'));
const audio = document.body; // remote audio plays from hidden elements here

let room: Room | undefined;
let seat: string | undefined; // lets the server give this participant a new token on reconnect

const show = (text: string) => {
  status.textContent = text;
};

// Asks the token server. It decides the identity; the API key secret stays there.
async function getToken(): Promise<string> {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room: roomInput.value, name: nameInput.value, seat }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; seat?: string; error?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
  seat = body.seat;
  return body.token;
}

/** Fills one select with the devices of a kind, keeping the current choice. */
function fill(select: HTMLSelectElement, devices: MediaDeviceInfo[], kind: MediaDeviceKind, current?: string) {
  const options = devices
    .filter((d) => d.kind === kind && d.deviceId)
    .map((d, i) => new Option(d.label || `${kind} ${i + 1}`, d.deviceId));
  select.replaceChildren(...options);
  if (current && options.some((o) => o.value === current)) select.value = current;
}

async function refreshDevices(): Promise<void> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cam = room?.localParticipant.getPublication('camera')?.track.mediaStreamTrack.getSettings().deviceId;
  const mic = room?.localParticipant.getPublication('microphone')?.track.mediaStreamTrack.getSettings().deviceId;
  fill(cameraSelect, devices, 'videoinput', cam);
  fill(micSelect, devices, 'audioinput', mic);
}

function reset(text: string): void {
  room = undefined;
  seat = undefined;
  tiles.clear();
  for (const a of audio.querySelectorAll(':scope > audio')) a.remove();
  controls.hidden = true;
  unmuteButton.hidden = true;
  form.hidden = false;
  joinButton.disabled = false;
  show(text);
}

/** The button labels follow the publications, not flags of our own. */
function syncButtons(): void {
  const me = room?.localParticipant;
  const mic = me?.getPublication('microphone');
  const cam = me?.getPublication('camera');
  muteButton.textContent = mic?.muted ? 'Unmute' : 'Mute';
  cameraButton.textContent = cam?.muted ? 'Camera on' : 'Camera off';
  screenButton.textContent = me?.getPublication('screen') ? 'Stop sharing' : 'Share screen';
  screenButton.hidden = !('getDisplayMedia' in (navigator.mediaDevices ?? {}));
}

function wire(r: Room): void {
  r.on('trackSubscribed', ({ participant, track }) => {
    if (track.kind === 'audio') {
      const a = track.attach();
      a.hidden = true;
      audio.append(a);
      return;
    }
    const label = participant.name ?? participant.identity;
    tiles.show(keyOf(participant.identity, track.source === 'screen' ? 'screen' : 'camera'), track.source === 'screen' ? `${label} (screen)` : label, track);
  });
  r.on('trackUnsubscribed', ({ participant, track }) => {
    for (const e of track.detach()) if (e instanceof HTMLAudioElement) e.remove();
    if (track.source === 'screen') tiles.remove(keyOf(participant.identity, 'screen'));
  });
  r.on('trackMuted', ({ participant, publication }) => {
    if (publication.source === 'microphone') tiles.setMuted(keyOf(participant.identity, 'camera'), publication.muted);
    if (participant.isLocal) syncButtons();
  });
  // Your own screen share ends here too when you stop it from the browser's bar.
  r.on('trackUnpublished', ({ participant, publication }) => {
    if (participant.isLocal && publication.source === 'screen') {
      tiles.remove(keyOf(participant.identity, 'screen'));
      syncButtons();
    }
  });
  r.on('participantLeft', ({ participant }) => tiles.removeParticipant(participant.identity));
  r.on('devicesChanged', () => void refreshDevices());
  r.on('reconnecting', () => show('Reconnecting...'));
  r.on('reconnected', () => show(`In room ${roomInput.value}`));
  r.on('disconnected', ({ reason, error }) => {
    reset(error ? `Left the room: ${reason} (${describe(error)})` : `Left the room: ${reason}`);
  });
  // Some browsers do not play sound until the user clicks something.
  r.on('playbackBlocked', () => {
    unmuteButton.hidden = false;
  });
}

// purpleume:excerpt start
async function publishCamera(r: Room, deviceId?: string): Promise<void> {
  const camera = await r.localParticipant.publishCamera(deviceId ? { deviceId } : {});
  tiles.show(keyOf(r.localParticipant.identity, 'camera'), `${nameInput.value} (you)`, camera.track);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  joinButton.disabled = true;
  show('Connecting...');
  try {
    // With getToken, the SDK fetches a new token itself when it reconnects.
    const r = await Room.connect(await getToken(), { getToken });
    room = r;
    wire(r);
    form.hidden = true;
    controls.hidden = false;
    show(`In room ${roomInput.value}`);
    await publishCamera(r);
    await r.localParticipant.publishMicrophone();
    syncButtons();
    await refreshDevices();
  } catch (err) {
    await room?.disconnect();
    reset(describe(err));
  }
});
// purpleume:excerpt end

// Mute keeps the track published and sends nothing; the indicator stays on.
muteButton.addEventListener('click', async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (!room || !mic) return;
  try {
    await room.localParticipant.setMuted('microphone', !mic.muted);
  } catch (err) {
    show(describe(err)); // forbidden: the server muted this microphone
  }
  syncButtons();
});

cameraButton.addEventListener('click', async () => {
  const cam = room?.localParticipant.getPublication('camera');
  if (!room || !cam) return;
  await room.localParticipant.setMuted('camera', !cam.muted).catch((err: unknown) => show(describe(err)));
  syncButtons();
});

screenButton.addEventListener('click', async () => {
  if (!room) return;
  const me = room.localParticipant;
  try {
    if (me.getPublication('screen')) {
      await me.unpublish('screen');
      tiles.remove(keyOf(me.identity, 'screen'));
    } else {
      // Called straight from the click: browsers allow the picker only then.
      const screen = await me.publishScreen();
      tiles.show(keyOf(me.identity, 'screen'), 'Your screen', screen.track);
    }
  } catch (err) {
    if (!(err instanceof PurpleumeError && err.code === 'device_permission_denied')) show(describe(err));
  }
  syncButtons();
});

// Another device: stop the old capture and publish the new one.
cameraSelect.addEventListener('change', async () => {
  if (!room) return;
  const wasMuted = room.localParticipant.getPublication('camera')?.muted ?? false;
  await room.localParticipant.unpublish('camera');
  await publishCamera(room, cameraSelect.value).catch((err: unknown) => show(describe(err)));
  if (wasMuted) await room.localParticipant.setMuted('camera', true);
  syncButtons();
});

micSelect.addEventListener('change', async () => {
  if (!room) return;
  const wasMuted = room.localParticipant.getPublication('microphone')?.muted ?? false;
  await room.localParticipant.unpublish('microphone');
  await room.localParticipant.publishMicrophone({ deviceId: micSelect.value }).catch((err: unknown) => show(describe(err)));
  if (wasMuted) await room.localParticipant.setMuted('microphone', true);
  syncButtons();
});

leaveButton.addEventListener('click', () => void room?.disconnect());

unmuteButton.addEventListener('click', () => {
  // resumePlayback must run inside the click, before any await.
  void room?.resumePlayback().then(() => {
    unmuteButton.hidden = (room?.playbackBlockedElements.length ?? 0) === 0;
  });
});

// The SDK leaves the room by itself when the page is closed or reloaded
// (leaveOnPageHide, on by default).
nameInput.focus();
