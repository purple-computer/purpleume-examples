// The meeting page: the lobby, then the call. The Django views decide the
// room and the identity; this script only asks for a token and draws.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { columns, pageCount, pageOf, PAGE_SIZE } from './layout.js';
import { ActiveSpeaker } from './speaker.js';

const $ = (id) => document.getElementById(id);
const code = JSON.parse($('meeting-code').textContent);
const show = (text) => {
  $('status').textContent = text;
};

// Django's CSRF protection stays on: POSTs carry the csrftoken cookie's value.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';
function post(path, data) {
  return fetch(path, {
    method: 'POST',
    headers: { 'X-CSRFToken': csrf(), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
  });
}

function describe(err) {
  if (err instanceof PurpleumeError && err.code === 'limit_exceeded') return 'This meeting is full for the plan of the account that runs it.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
}

// The session says who this is; the view picks the room, identity and grants.
async function getToken() {
  const res = await post(`/m/${code}/token`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `token: HTTP ${res.status}`);
  return data.token;
}

// ---- The lobby: a camera preview and the device lists ----

let preview = null;

async function fillDevices(cameraSelect, micSelect) {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  for (const [select, kind] of [
    [cameraSelect, 'videoinput'],
    [micSelect, 'audioinput'],
  ]) {
    const chosen = select.value;
    select.replaceChildren(select.options[0]);
    for (const d of devices.filter((d) => d.kind === kind && d.deviceId)) {
      select.append(new Option(d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${select.length}`, d.deviceId));
    }
    if ([...select.options].some((o) => o.value === chosen)) select.value = chosen;
  }
}

async function startPreview() {
  preview?.getTracks().forEach((t) => t.stop());
  const deviceId = $('lobby-camera').value;
  try {
    preview = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : true, audio: true });
    $('preview').srcObject = preview;
    show('');
  } catch (err) {
    show(`Camera or microphone: ${err.message}. You can still join.`);
  }
  await fillDevices($('lobby-camera'), $('lobby-microphone'));
}

$('lobby-camera').onchange = () => void startPreview();

// ---- The call ----

let room = null;
let speaker = null;
let speaking;
let page = 0;
const tiles = new Map(); // `${identity}:${source}` -> <figure>

$('lobby-form').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Joining...');
  const res = await post(`/m/${code}/join`, { name: $('name').value });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('join').disabled = false;
    return show(data.error ?? `join: HTTP ${res.status}`);
  }
  const cameraId = $('lobby-camera').value || undefined;
  const microphoneId = $('lobby-microphone').value || undefined;
  // The SDK captures the devices itself; the preview lets go of them.
  preview?.getTracks().forEach((t) => t.stop());
  preview = null;
  try {
    room = await Room.connect(await getToken(), { getToken });
  } catch (err) {
    $('join').disabled = false;
    return show(describe(err));
  }
  window.room = room; // for the browser console
  speaker = new ActiveSpeaker((identity) => {
    speaking = identity;
    render();
  });
  for (const event of ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'connectionQuality']) {
    room.on(event, render);
  }
  room.on('reconnecting', () => ($('banner').hidden = false));
  room.on('reconnected', () => ($('banner').hidden = true));
  room.on('limitExceeded', ({ message }) => show(message));
  room.on('playbackBlocked', () => ($('sound').hidden = false));
  room.on('devicesChanged', () => void fillDevices($('call-camera'), $('call-microphone')));
  room.on('disconnected', ({ reason, error }) => {
    speaker?.close();
    speaker = null;
    for (const el of tiles.values()) el.remove();
    tiles.clear();
    $('audio').replaceChildren();
    $('call').hidden = true;
    $('lobby').hidden = false;
    $('join').disabled = false;
    show(reason === 'client_initiated' ? 'You left the meeting.' : error ? describe(error) : `The meeting ended: ${reason}.`);
    room = null;
    void startPreview();
  });
  $('lobby').hidden = true;
  $('call').hidden = false;
  show('');
  await fillDevices($('call-camera'), $('call-microphone'));
  $('call-camera').value = cameraId ?? '';
  $('call-microphone').value = microphoneId ?? '';
  try {
    // Simulcast is on for cameras: each viewer receives the layer that fits its bandwidth.
    await room.localParticipant.publishCamera({ deviceId: cameraId });
  } catch (err) {
    show(`Camera: ${describe(err)}`);
  }
  try {
    await room.localParticipant.publishMicrophone({ deviceId: microphoneId });
  } catch (err) {
    show(`Microphone: ${describe(err)}`);
  }
  render();
};

/** Everyone in the meeting, you first. */
function people() {
  return room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
}

/** A tile for one participant's camera or screen, made once and kept. */
function tile(participant, source) {
  const key = `${participant.identity}:${source}`;
  let el = tiles.get(key);
  if (!el) {
    el = document.createElement('figure');
    el.className = `tile ${source}`;
    el.dataset.identity = participant.identity;
    el.dataset.source = source;
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    const caption = document.createElement('figcaption');
    caption.innerHTML = '<span class="dot"></span><span class="name"></span>';
    el.append(video, caption);
    tiles.set(key, el);
  }
  const publication = participant.getPublication(source);
  const track = publication && !publication.muted ? publication.track : undefined;
  const video = el.querySelector('video');
  if (el.track !== track) {
    el.track?.detach(video);
    // attach() is what lets the SDK blur or black out flagged video.
    if (track) track.attach(video);
    el.track = track;
  }
  const label = participant.isLocal ? 'You' : (participant.name ?? participant.identity);
  el.querySelector('.name').textContent = source === 'screen' ? `${label}: screen` : label;
  el.querySelector('.dot').className = `dot ${participant.connectionQuality}`;
  el.classList.toggle('speaking', source === 'camera' && participant.identity === speaking);
  return el;
}

/** Remote microphones play in hidden <audio> elements, whatever page is shown. */
function syncAudio() {
  const wanted = new Map();
  const meters = new Map();
  for (const p of people()) {
    const mic = p.getPublication('microphone');
    if (!mic?.track || mic.muted) continue;
    meters.set(p.identity, mic.track);
    if (!p.isLocal) wanted.set(mic.track.sid, mic.track);
  }
  for (const el of [...$('audio').children]) {
    if (!wanted.has(el.dataset.sid)) {
      el.track.detach(el);
      el.remove();
    }
  }
  for (const [sid, track] of wanted) {
    if ($('audio').querySelector(`[data-sid="${CSS.escape(sid)}"]`)) continue;
    const el = track.attach();
    el.dataset.sid = sid;
    el.track = track;
    $('audio').append(el);
  }
  speaker?.update(meters);
}

function render() {
  if (!room) return;
  syncAudio();
  const everyone = people();
  const presenter = everyone.find((p) => p.getPublication('screen')?.track);
  const used = new Set();
  const place = (parent, els) => {
    els.forEach((el) => used.add(el));
    parent.replaceChildren(...els);
  };

  if (presenter) {
    // Someone shares a screen: it takes the large area, the cameras go beside it.
    $('grid').hidden = true;
    $('pager').hidden = true;
    $('presenter').hidden = false;
    place($('screen-area'), [tile(presenter, 'screen')]);
    place($('strip'), everyone.map((p) => tile(p, 'camera')));
  } else {
    $('presenter').hidden = true;
    $('grid').hidden = false;
    const shown = pageOf(everyone, page);
    page = shown.page;
    $('grid').style.gridTemplateColumns = `repeat(${columns(shown.items.length)}, 1fr)`;
    place($('grid'), shown.items.map((p) => tile(p, 'camera')));
    const pages = pageCount(everyone.length, PAGE_SIZE);
    $('pager').hidden = pages < 2;
    $('page').textContent = `Page ${page + 1} of ${pages}`;
    $('prev').disabled = page === 0;
    $('next').disabled = page >= pages - 1;
  }
  // Tiles of people who left, and of pages not shown, stop rendering.
  for (const [key, el] of tiles) {
    if (used.has(el)) continue;
    el.track?.detach(el.querySelector('video'));
    el.remove();
    tiles.delete(key);
  }

  const me = room.localParticipant;
  const mic = me.getPublication('microphone');
  const cam = me.getPublication('camera');
  $('mute').textContent = mic?.muted ? 'Unmute' : 'Mute';
  $('mute').disabled = !mic;
  $('camera').textContent = cam && !cam.muted ? 'Stop camera' : 'Start camera';
  const mine = Boolean(me.getPublication('screen'));
  $('share').textContent = mine ? 'Stop sharing' : 'Share screen';
  // One presenter at a time: the button is off for others while someone shares.
  $('share').disabled = Boolean(presenter) && !mine;
}

$('prev').onclick = () => {
  page--;
  render();
};
$('next').onclick = () => {
  page++;
  render();
};

async function act(work) {
  try {
    await work();
  } catch (err) {
    show(describe(err));
  }
  render();
}

$('mute').onclick = () => act(() => room.localParticipant.setMuted('microphone', !room.localParticipant.getPublication('microphone').muted));
$('camera').onclick = () =>
  act(async () => {
    const cam = room.localParticipant.getPublication('camera');
    if (cam) await room.localParticipant.setMuted('camera', !cam.muted);
    else await room.localParticipant.publishCamera({ deviceId: $('call-camera').value || undefined });
  });
// From the click handler: browsers open the screen picker only for a user action.
$('share').onclick = () =>
  act(async () => {
    if (room.localParticipant.getPublication('screen')) await room.localParticipant.unpublish('screen');
    else await room.localParticipant.publishScreen();
  });
// Another device replaces the published track: unpublish, then publish with the new device.
$('call-camera').onchange = () =>
  act(async () => {
    await room.localParticipant.unpublish('camera');
    await room.localParticipant.publishCamera({ deviceId: $('call-camera').value || undefined });
  });
$('call-microphone').onchange = () =>
  act(async () => {
    await room.localParticipant.unpublish('microphone');
    await room.localParticipant.publishMicrophone({ deviceId: $('call-microphone').value || undefined });
  });
$('sound').onclick = () => void room?.resumePlayback().then(() => ($('sound').hidden = room.playbackBlockedElements.length === 0));
$('leave').onclick = () => void room?.disconnect();

$('join').disabled = false; // the SDK has loaded
void startPreview();
