// The call page. It runs in Electron's renderer with the same Web SDK as a
// browser page; `window.desktop` (preload.cjs) is its only way to the main
// process: tokens, the screen picker and closing the window.
import { PurpleumeError, Room } from '../node_modules/@purpleume/rtc/dist/index.js';

import { formatStats } from './stats.js';

const $ = (id) => document.getElementById(id);
const desktop = window.desktop;

let room;
let statsTimer;

const note = (text) => ($('note').textContent = text);
const describe = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));

// --- joining ------------------------------------------------------------------

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  note('');
  $('join').disabled = true;
  const request = { room: $('room').value, name: $('name').value };
  try {
    // The first token carries the passcode; getToken asks again without it
    // when a reconnect needs a fresh token.
    const token = await desktop.token({ ...request, passcode: $('passcode').value });
    room = await Room.connect(token, { getToken: () => desktop.token(request) });
    desktop.setInCall(true);
    wire(room);
    $('join-form').hidden = true;
    $('call').hidden = false;
    await room.localParticipant.publishCamera().catch((err) => note(`Camera: ${describe(err)}`));
    await room.localParticipant.publishMicrophone().catch((err) => note(`Microphone: ${describe(err)}`));
    drawLocal();
    await fillMenus();
  } catch (err) {
    await room?.disconnect();
    room = undefined;
    note(describe(err));
    $('join').disabled = false;
  }
};

function wire(r) {
  r.on('trackSubscribed', ({ participant, track }) => {
    if (track.kind === 'audio') return void $('audio').append(track.attach());
    if (track.source === 'screen') return showStage(track, `${participant.name ?? participant.identity}'s screen`);
    track.attach(tile(participant.identity, participant.name ?? participant.identity).querySelector('video'));
  });
  r.on('trackUnsubscribed', ({ track }) => {
    for (const el of track.detach()) if (el.tagName === 'AUDIO') el.remove();
    if (track.source === 'screen') hideStage(track);
  });
  r.on('participantLeft', ({ participant }) => {
    tiles.get(participant.identity)?.remove();
    tiles.delete(participant.identity);
  });
  // Your own share ended, from the picker's Cancel or the system: back to the cameras.
  r.on('trackUnpublished', ({ participant, publication }) => {
    if (participant.isLocal && publication.source === 'screen') hideStage(publication.track);
    updateButtons();
  });
  r.on('trackMuted', updateButtons);
  // A headset or a USB camera was plugged in or removed.
  r.on('devicesChanged', fillMenus);
  r.on('reconnecting', () => ($('banner').hidden = false));
  r.on('reconnected', () => ($('banner').hidden = true));
  r.on('limitExceeded', (e) => note(e.message));
  r.on('disconnected', ({ reason, error }) => reset(reason === 'client_initiated' ? 'You left the call.' : error ? describe(error) : `The call ended: ${reason}.`));
}

function reset(text) {
  room = undefined;
  desktop.setInCall(false);
  clearInterval(statsTimer);
  tiles.clear();
  $('tiles').replaceChildren();
  $('audio').replaceChildren();
  hideStage();
  $('stats').hidden = true;
  $('call').hidden = true;
  $('join-form').hidden = false;
  $('join').disabled = false;
  note(text);
}

// The main process asks the page to leave before it closes the window.
desktop.onLeave(async () => {
  await room?.disconnect().catch(() => {});
  desktop.left();
});

// --- drawing ------------------------------------------------------------------

const tiles = new Map(); // identity -> <figure>

function tile(identity, label) {
  let fig = tiles.get(identity);
  if (!fig) {
    fig = document.createElement('figure');
    fig.dataset.identity = identity;
    const video = Object.assign(document.createElement('video'), { autoplay: true, playsInline: true, muted: true });
    fig.append(video, document.createElement('figcaption'));
    tiles.set(identity, fig);
    $('tiles').append(fig);
  }
  if (label) fig.querySelector('figcaption').textContent = label;
  return fig;
}

function drawLocal() {
  const lp = room.localParticipant;
  const fig = tile(lp.identity, `${lp.name ?? 'You'} (you)`);
  const video = fig.querySelector('video');
  video.classList.add('mirror');
  const camera = lp.getPublication('camera');
  if (camera) camera.track.attach(video);
  else video.srcObject = null;
  updateButtons();
}

function showStage(track, caption) {
  track.attach($('stage').querySelector('video'));
  $('stage').dataset.sid = track.sid;
  $('stage').querySelector('figcaption').textContent = caption;
  $('stage').hidden = false;
}

function hideStage(track) {
  if (track && $('stage').dataset.sid !== track.sid) return;
  $('stage').querySelector('video').srcObject = null;
  delete $('stage').dataset.sid;
  $('stage').hidden = true;
}

function updateButtons() {
  if (!room) return;
  const lp = room.localParticipant;
  $('mute').textContent = lp.getPublication('microphone')?.muted ? 'Unmute' : 'Mute';
  $('camera').textContent = lp.getPublication('camera') ? 'Stop camera' : 'Start camera';
  $('share').textContent = lp.getPublication('screen') ? 'Stop sharing' : 'Share screen';
}

// --- the screen picker --------------------------------------------------------

// The main process sends the screens and windows when the SDK asks for a
// screen (publishScreen); whatever happens, it gets exactly one answer.
desktop.onPicker((sources) => {
  const buttons = sources.map((s) => {
    const button = document.createElement('button');
    button.dataset.sourceId = s.id;
    if (s.thumbnail) button.append(Object.assign(document.createElement('img'), { src: s.thumbnail, alt: '' }));
    button.append(`${s.kind === 'screen' ? 'Screen' : 'Window'}: ${s.name}`);
    button.onclick = () => answer(s.id);
    return button;
  });
  $('sources').replaceChildren(...buttons);
  answered = false;
  $('picker').showModal();
});

let answered = true;
let choice = null;
function answer(id) {
  if (!answered) {
    choice = id;
    desktop.choose(id);
  }
  answered = true;
  $('picker').close();
}
$('picker').addEventListener('close', () => answer(null));
$('picker-cancel').onclick = () => answer(null);

$('share').onclick = async () => {
  const lp = room.localParticipant;
  try {
    if (lp.getPublication('screen')) {
      await lp.unpublish('screen');
      hideStage();
    } else {
      if ((await desktop.screenAccess()) === 'denied') {
        return note('Allow this app in System Settings > Privacy & Security > Screen Recording, then restart it.');
      }
      choice = undefined;
      const pub = await lp.publishScreen({ contentHint: 'detail' });
      showStage(pub.track, 'Your screen');
    }
  } catch (err) {
    // Cancel in the picker rejects publishScreen: nothing to say then.
    if (choice !== null) note(`Screen: ${describe(err)}`);
  }
  updateButtons();
};

// --- devices, mute, diagnostics -----------------------------------------------

async function fillMenus() {
  if (!room) return;
  const all = await navigator.mediaDevices.enumerateDevices();
  const using = (source) => room?.localParticipant.getPublication(source)?.track?.mediaStreamTrack.getSettings().deviceId ?? '';
  const fill = (select, kind, value) => {
    const list = all.filter((d) => d.kind === kind);
    select.replaceChildren(...list.map((d, i) => new Option(d.label || `Device ${i + 1}`, d.deviceId)));
    if (list.some((d) => d.deviceId === value)) select.value = value;
  };
  fill($('camera-select'), 'videoinput', using('camera'));
  fill($('microphone-select'), 'audioinput', using('microphone'));
}

/** One camera and one microphone at a time: unpublish, then publish from the new device. */
async function switchDevice(source, deviceId) {
  const lp = room.localParticipant;
  const muted = lp.getPublication(source)?.muted;
  if (lp.getPublication(source)) await lp.unpublish(source);
  if (source === 'camera') await lp.publishCamera({ deviceId });
  else await lp.publishMicrophone({ deviceId });
  if (muted) await lp.setMuted(source, true);
  drawLocal();
}

const run = (action) => () => action().catch((err) => note(describe(err)));

$('camera-select').onchange = run(() => switchDevice('camera', $('camera-select').value));
$('microphone-select').onchange = run(() => switchDevice('microphone', $('microphone-select').value));
$('mute').onclick = run(async () => {
  const mic = room.localParticipant.getPublication('microphone');
  if (mic) await room.localParticipant.setMuted('microphone', !mic.muted);
  updateButtons();
});
$('camera').onclick = run(async () => {
  const lp = room.localParticipant;
  if (lp.getPublication('camera')) await lp.unpublish('camera');
  else await lp.publishCamera({ deviceId: $('camera-select').value || undefined });
  drawLocal();
});
$('leave').onclick = run(() => room.disconnect());

// Round trip, packet loss and bitrates, for support requests.
$('stats-toggle').onclick = () => {
  $('stats').hidden = !$('stats').hidden;
  clearInterval(statsTimer);
  if ($('stats').hidden) return;
  const update = async () => {
    if (!room) return;
    const stats = await room.getStats();
    $('stats').textContent = formatStats(stats, { region: room.region, via: room.connectionInfo?.via });
  };
  void update();
  statsTimer = setInterval(update, 2000);
};
