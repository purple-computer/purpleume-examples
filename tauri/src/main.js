// The call page. It runs in the system WebView (WebView2 on Windows, WKWebView
// on macOS, WebKitGTK on Linux) with the same Web SDK as a browser page. The
// Rust side (src-tauri/src/lib.rs) tells it where the token server is and
// asks it to leave the call before the window closes.
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Room } from '@purpleume/rtc';

import { checkJoin, describe, endedText } from './lib/describe.js';
import { requestToken } from './lib/token.js';

const $ = (id) => document.getElementById(id);
const note = (text) => ($('note').textContent = text);
// Outside Tauri (the Vite page in a browser): VITE_TOKEN_SERVER_URL, or the
// token server on this computer.
const serverUrl = isTauri() ? invoke('token_server') : Promise.resolve(import.meta.env.VITE_TOKEN_SERVER_URL || 'http://127.0.0.1:3001');
const setInCall = (inCall) => (isTauri() ? invoke('set_in_call', { inCall }) : Promise.resolve());

let room;

// purpleume:excerpt start
async function join(form) {
  const server = await serverUrl;
  // The identity comes back with the first token; a fresh token for the same
  // identity keeps a reconnection the same participant.
  let identity;
  const getToken = async () => {
    const answer = await requestToken({ serverUrl: server, ...form, identity });
    identity = answer.identity;
    return answer.token;
  };
  room = await Room.connect(await getToken(), { getToken });
  await setInCall(true);
  wire(room);
  await room.localParticipant.publishCamera({ deviceId: $('cameras').value || undefined }).catch((err) => note(`Camera: ${describe(err)}`));
  await room.localParticipant.publishMicrophone().catch((err) => note(`Microphone: ${describe(err)}`));
  drawLocal();
}

function wire(r) {
  r.on('trackSubscribed', ({ participant, track }) => {
    if (track.kind === 'audio') return void $('audio').append(track.attach());
    track.attach(tile(participant.identity, participant.name ?? participant.identity).querySelector('video'));
  });
  r.on('trackUnsubscribed', ({ track }) => {
    for (const el of track.detach()) if (el.tagName === 'AUDIO') el.remove();
  });
  r.on('participantLeft', ({ participant }) => {
    tiles.get(participant.identity)?.remove();
    tiles.delete(participant.identity);
  });
  // purpleume:excerpt end
  r.on('trackMuted', updateButtons);
  r.on('trackUnpublished', updateButtons);
  r.on('devicesChanged', fillCameras); // a USB camera was plugged in or removed
  r.on('reconnecting', () => ($('banner').hidden = false));
  r.on('reconnected', () => ($('banner').hidden = true));
  r.on('limitExceeded', (e) => note(e.message));
  r.on('disconnected', ({ reason, error }) => reset(error && reason !== 'client_initiated' ? describe(error) : endedText(reason)));
}

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = { name: $('name').value, room: $('room').value, passcode: $('passcode').value };
  const problem = checkJoin(form);
  if (problem) return void note(problem);
  note('Joining…');
  $('join').disabled = true;
  try {
    await join(form);
    $('join-form').hidden = true;
    $('call').hidden = false;
    if ($('note').textContent === 'Joining…') note('');
    await fillCameras();
  } catch (err) {
    await room?.disconnect().catch(() => {});
    room = undefined;
    note(describe(err));
    $('join').disabled = false;
  }
};

// The Rust side asks to leave before the window closes.
if (isTauri()) {
  listen('leave-call', async () => {
    await room?.disconnect().catch(() => {});
    await invoke('left');
  });
}

function reset(text) {
  room = undefined;
  setInCall(false);
  tiles.clear();
  $('tiles').replaceChildren();
  $('audio').replaceChildren();
  $('banner').hidden = true;
  $('call').hidden = true;
  $('join-form').hidden = false;
  $('join').disabled = false;
  note(text);
}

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
  fig.querySelector('figcaption').textContent = label;
  return fig;
}

function drawLocal() {
  const lp = room.localParticipant;
  const video = tile(lp.identity, `${lp.name ?? 'You'} (you)`).querySelector('video');
  video.classList.add('mirror');
  const camera = lp.getPublication('camera');
  if (camera?.track) camera.track.attach(video);
  else video.srcObject = null;
  updateButtons();
}

function updateButtons() {
  if (!room) return;
  const lp = room.localParticipant;
  $('mute').textContent = lp.getPublication('microphone')?.muted ? 'Unmute' : 'Mute';
  $('camera').textContent = lp.getPublication('camera') ? 'Stop camera' : 'Start camera';
}

// The camera menu: labels are known once the camera has been allowed.
async function fillCameras() {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const current = $('cameras').value;
  $('cameras').replaceChildren(
    ...devices.filter((d) => d.kind === 'videoinput').map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId)),
  );
  if (current) $('cameras').value = current;
  $('cameras').hidden = $('cameras').options.length < 2;
}

async function publishCamera() {
  const lp = room.localParticipant;
  if (lp.getPublication('camera')) await lp.unpublish('camera').catch(() => {});
  await lp.publishCamera({ deviceId: $('cameras').value || undefined }).catch((err) => note(`Camera: ${describe(err)}`));
  drawLocal();
}

$('mute').onclick = async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (mic) await room.localParticipant.setMuted(mic, !mic.muted).catch((err) => note(describe(err)));
  updateButtons();
};

$('camera').onclick = async () => {
  if (!room) return;
  if (room.localParticipant.getPublication('camera')) {
    await room.localParticipant.unpublish('camera').catch((err) => note(describe(err)));
    drawLocal();
  } else {
    await publishCamera();
  }
};

// Another camera: unpublish and publish again from it.
$('cameras').onchange = () => room?.localParticipant.getPublication('camera') && publishCamera();

$('leave').onclick = () => room?.disconnect();
