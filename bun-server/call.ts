// The page's code. Bun bundles it, with @purpleume/rtc from node_modules,
// when it serves index.html: there is no separate build step.
import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id).value;
const show = (text: string) => {
  $('status').textContent = text;
};
let room: Room | undefined;

async function post(path: string, body?: unknown): Promise<Record<string, any>> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${path}: HTTP ${res.status}`);
  return data;
}

// The session cookie says who this is and which room; the server picks
// the identity and the grants, and the API key secret stays there.
const getToken = async (): Promise<string> => (await post('/api/token')).token;

function tileFor(identity: string, label: string): HTMLElement {
  let tile = document.querySelector<HTMLElement>(`[data-identity="${CSS.escape(identity)}"]`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.identity = identity;
    const name = document.createElement('span');
    name.textContent = label;
    tile.append(name);
    $('grid').append(tile);
  }
  return tile;
}

function reset(text: string) {
  room = undefined;
  $('grid').replaceChildren();
  $('controls').hidden = true;
  $('unmute').hidden = true;
  $('sign-in').hidden = false;
  $<HTMLButtonElement>('join').disabled = false;
  show(text);
}

$('sign-in').onsubmit = async (event) => {
  event.preventDefault();
  $<HTMLButtonElement>('join').disabled = true;
  show('Signing in...');
  try {
    await post('/api/session', { name: input('name'), room: input('room'), passcode: input('passcode') });
    show('Connecting...');
    // With getToken, the SDK asks the server for a new token when it reconnects.
    const r = await Room.connect(await getToken(), { getToken });
    room = r;
    Object.assign(window, { room: r }); // for the browser console
    r.on('trackSubscribed', ({ participant, track }) => {
      const el = track.attach();
      if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(el);
      else {
        el.hidden = true;
        $('grid').append(el);
      }
    });
    r.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    r.on('participantLeft', ({ participant }) => {
      document.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
    });
    r.on('reconnecting', () => show('Reconnecting...'));
    r.on('reconnected', () => show(`In room ${r.name}`));
    r.on('disconnected', ({ reason }) => reset(`Left the room: ${reason}`));
    r.on('playbackBlocked', () => {
      $('unmute').hidden = false;
    });

    $('sign-in').hidden = true;
    $('controls').hidden = false;
    show(`In room ${r.name}`);
    const camera = await r.localParticipant.publishCamera();
    tileFor(r.localParticipant.identity, `${input('name')} (you)`).prepend(camera.track.attach());
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String((err as Error).message ?? err));
  }
};
$('leave').onclick = () => room?.disconnect();
$('unmute').onclick = async () => {
  if (!room) return;
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
$<HTMLButtonElement>('join').disabled = false; // the SDK has loaded
