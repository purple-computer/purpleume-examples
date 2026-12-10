// The app: an Ionic page that runs the purpleUMe Web SDK in the Capacitor
// WebView. Camera and microphone come from getUserMedia in the WebView; the
// native side asks Android or iOS for the permissions (see README.md).
import '@ionic/core/css/ionic.bundle.css';
import { initialize } from '@ionic/core/components';
import { defineCustomElement as defineApp } from '@ionic/core/components/ion-app.js';
import { defineCustomElement as defineButton } from '@ionic/core/components/ion-button.js';
import { defineCustomElement as defineButtons } from '@ionic/core/components/ion-buttons.js';
import { defineCustomElement as defineChip } from '@ionic/core/components/ion-chip.js';
import { defineCustomElement as defineContent } from '@ionic/core/components/ion-content.js';
import { defineCustomElement as defineFooter } from '@ionic/core/components/ion-footer.js';
import { defineCustomElement as defineHeader } from '@ionic/core/components/ion-header.js';
import { defineCustomElement as defineInput } from '@ionic/core/components/ion-input.js';
import { defineCustomElement as defineItem } from '@ionic/core/components/ion-item.js';
import { defineCustomElement as defineList } from '@ionic/core/components/ion-list.js';
import { defineCustomElement as defineNote } from '@ionic/core/components/ion-note.js';
import { defineCustomElement as defineTitle } from '@ionic/core/components/ion-title.js';
import { defineCustomElement as defineToolbar } from '@ionic/core/components/ion-toolbar.js';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Room } from '@purpleume/rtc';

import { checkJoin, describe, endedText, otherFacing } from './lib/describe.js';
import { fetchPost, requestToken, tokenServerUrl } from './lib/token.js';

initialize();
for (const define of [defineApp, defineButton, defineButtons, defineChip, defineContent, defineFooter, defineHeader, defineInput, defineItem, defineList, defineNote, defineTitle, defineToolbar]) define();

const $ = (id) => document.getElementById(id);
const note = (text) => ($('note').textContent = text);
const serverUrl = tokenServerUrl(import.meta.env.VITE_TOKEN_SERVER_URL, Capacitor.getPlatform());

// In the app, the request goes through Capacitor's native HTTP: the WebView's
// page is https://localhost, and a fetch to an http:// token server on your
// computer would be blocked as mixed content. In a browser, fetch.
async function post(url, headers, data) {
  if (!Capacitor.isNativePlatform()) return fetchPost(url, headers, data);
  const res = await CapacitorHttp.post({ url, headers, data, connectTimeout: 10000, readTimeout: 10000 });
  return { status: res.status, data: res.data };
}

let room;
let facing = 'user';

// purpleume:excerpt start
async function join(form) {
  // The identity comes back with the first token; a fresh token for the same
  // identity keeps a reconnection the same participant.
  let identity;
  const getToken = async () => {
    const answer = await requestToken({ serverUrl, ...form, identity }, post);
    identity = answer.identity;
    return answer.token;
  };
  room = await Room.connect(await getToken(), { getToken });
  wire(room);
  // getUserMedia in the WebView: Capacitor turns the WebView's request into
  // the Android permission dialog; iOS asks with the texts of Info.plist.
  await room.localParticipant
    .publishCamera({ facingMode: facing, width: 960, height: 540 })
    .catch((err) => note(`Camera: ${describe(err)}`));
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
  r.on('reconnecting', () => ($('banner').hidden = false));
  r.on('reconnected', () => ($('banner').hidden = true));
  r.on('limitExceeded', (e) => note(e.message));
  r.on('playbackBlocked', () => note('Tap anywhere to hear the others.'));
  r.on('disconnected', ({ reason, error }) => reset(error && reason !== 'client_initiated' ? describe(error) : endedText(reason)));
}

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = { name: String($('name').value ?? ''), room: String($('room').value ?? ''), passcode: String($('passcode').value ?? '') };
  const problem = checkJoin(form);
  if (problem) return void note(problem);
  note('Joining…');
  $('join').disabled = true;
  try {
    await join(form);
    $('join-form').hidden = true;
    $('call').hidden = false;
    $('controls').hidden = false;
    if ($('note').textContent === 'Joining…') note('');
  } catch (err) {
    await room?.disconnect().catch(() => {});
    room = undefined;
    note(describe(err));
    $('join').disabled = false;
  }
};

// Audio that the WebView did not let play starts with the next tap.
document.addEventListener('click', () => {
  for (const el of $('audio').querySelectorAll('audio')) el.play().catch(() => {});
});

function reset(text) {
  room = undefined;
  tiles.clear();
  $('tiles').replaceChildren();
  $('audio').replaceChildren();
  $('banner').hidden = true;
  $('call').hidden = true;
  $('controls').hidden = true;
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
  video.classList.toggle('mirror', facing === 'user');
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
  $('flip').disabled = !lp.getPublication('camera');
}

$('mute').onclick = async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (mic) await room.localParticipant.setMuted(mic, !mic.muted).catch((err) => note(describe(err)));
  updateButtons();
};

$('camera').onclick = async () => {
  const lp = room?.localParticipant;
  if (!lp) return;
  if (lp.getPublication('camera')) await lp.unpublish('camera').catch((err) => note(describe(err)));
  else await lp.publishCamera({ facingMode: facing, width: 960, height: 540 }).catch((err) => note(`Camera: ${describe(err)}`));
  drawLocal();
};

// Front and back camera: publish the camera again with the other facingMode.
$('flip').onclick = async () => {
  const lp = room?.localParticipant;
  if (!lp?.getPublication('camera')) return;
  facing = otherFacing(facing);
  await lp.unpublish('camera').catch(() => {});
  await lp.publishCamera({ facingMode: facing, width: 960, height: 540 }).catch((err) => note(`Camera: ${describe(err)}`));
  drawLocal();
};

$('leave').onclick = () => room?.disconnect();
