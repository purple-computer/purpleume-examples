// The meeting page: the lobby, then the call. Plain JavaScript modules,
// loaded through the import map (config/importmap.rb), with the browser SDK.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { columns, pageCount, pageOf } from 'layout';
import { initialSpeakerState, nextSpeaker } from 'speaker';

const $ = (id) => document.getElementById(id);
const { joinUrl, tokenUrl } = document.querySelector('main').dataset;
// Rails checks the authenticity token on every POST; csrf_meta_tags puts it in the page.
const csrfToken = document.querySelector('meta[name="csrf-token"]').content;

/** A POST to this Rails app, with the CSRF token in its header. */
async function post(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-csrf-token': csrfToken },
    body: JSON.stringify(body),
  });
  const answer = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
  return answer;
}

let room;
let page = 0;
let speaker;
let preview;
const tiles = new Map(); // identity -> <figure>

function note(text) {
  $('note').textContent = text;
}

function describe(err) {
  if (err instanceof PurpleumeError && err.code === 'limit_exceeded') return 'This meeting is full for the plan of the account that runs it.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
}

// --- the lobby ----------------------------------------------------------------

/** Preview the chosen camera and microphone, and list the devices. */
async function startPreview() {
  stopPreview();
  const cameraId = $('lobby-camera').value;
  const microphoneId = $('lobby-microphone').value;
  try {
    preview = await navigator.mediaDevices.getUserMedia({
      video: cameraId ? { deviceId: { exact: cameraId } } : true,
      audio: microphoneId ? { deviceId: { exact: microphoneId } } : true,
    });
    $('preview').srcObject = preview;
  } catch (err) {
    note(`Camera or microphone: ${err.message}. You can still join and turn them on later.`);
  }
  // Labels are filled in once the page has permission.
  const all = await navigator.mediaDevices.enumerateDevices();
  fill($('lobby-camera'), all.filter((d) => d.kind === 'videoinput'), cameraId, 'Default');
  fill($('lobby-microphone'), all.filter((d) => d.kind === 'audioinput'), microphoneId, 'Default');
}

function stopPreview() {
  preview?.getTracks().forEach((t) => t.stop());
  preview = undefined;
}

function fill(select, devices, value, first) {
  const options = devices.map((d, i) => new Option(d.label || `Device ${i + 1}`, d.deviceId));
  if (first) options.unshift(new Option(first, ''));
  select.replaceChildren(...options);
  if ([...select.options].some((o) => o.value === value)) select.value = value;
}

$('lobby-camera').onchange = startPreview;
$('lobby-microphone').onchange = startPreview;

$('lobby').onsubmit = async (event) => {
  event.preventDefault();
  note('');
  $('join').disabled = true;
  try {
    await post(joinUrl, { name: $('name').value });
    await join({ cameraId: $('lobby-camera').value, microphoneId: $('lobby-microphone').value });
  } catch (err) {
    note(describe(err));
    $('join').disabled = false;
  }
};

// --- joining ------------------------------------------------------------------

// Called to join and again when a reconnect needs a fresh token. The server
// knows the meeting from the URL and the person from the encrypted cookie.
async function getToken() {
  return (await post(tokenUrl)).token;
}

async function join({ cameraId, microphoneId }) {
  stopPreview();
  room = await Room.connect(await getToken(), { getToken });
  for (const name of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackPublished', 'trackUnpublished', 'trackMuted', 'connectionQuality']) {
    room.on(name, render);
  }
  // Microphones play from hidden audio elements; video elements carry no sound.
  room.on('trackSubscribed', ({ track }) => {
    if (track.kind === 'audio') $('audio').append(track.attach());
  });
  // Detach from every element; remove only the audio ones, the tiles keep theirs.
  room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.tagName === 'AUDIO' && el.remove()));
  room.on('reconnecting', () => ($('banner').hidden = false));
  room.on('reconnected', () => ($('banner').hidden = true));
  room.on('playbackBlocked', () => ($('play').hidden = false));
  room.on('limitExceeded', (e) => note(e.message));
  room.on('devicesChanged', fillCallMenus);
  room.on('disconnected', ({ reason, error }) => leave(reason === 'client_initiated' ? 'You left the meeting.' : error ? describe(error) : `The meeting ended: ${reason}.`));

  $('lobby').hidden = true;
  $('call').hidden = false;
  render();
  // Cameras use simulcast, so each viewer receives the layer that fits.
  await room.localParticipant.publishCamera({ deviceId: cameraId || undefined }).catch((err) => note(`Camera: ${describe(err)}`));
  await room.localParticipant.publishMicrophone({ deviceId: microphoneId || undefined }).catch((err) => note(`Microphone: ${describe(err)}`));
  render();
  await fillCallMenus();
}

function leave(text) {
  room = undefined;
  for (const meter of meters.values()) meter.source.disconnect();
  meters.clear();
  tiles.clear();
  $('grid').replaceChildren();
  $('strip').replaceChildren();
  $('audio').replaceChildren();
  $('call').hidden = true;
  $('lobby').hidden = false;
  $('join').disabled = false;
  note(text);
  void startPreview();
}

// --- drawing ------------------------------------------------------------------

/** Everyone in the meeting, you first. */
function people() {
  return room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
}

/** A screen being shared, with whose it is. Remote ones only once subscribed. */
function sharedScreen() {
  for (const p of people()) {
    const pub = p.getPublication('screen');
    if (pub?.track) return { participant: p, track: pub.track };
  }
  return undefined;
}

function render() {
  if (!room) return;
  const everyone = people();
  const shared = sharedScreen();
  for (const identity of tiles.keys()) {
    if (!everyone.some((p) => p.identity === identity)) tiles.delete(identity);
  }
  const figures = everyone.map(tile);

  if (shared) {
    // Presenter layout: the shared screen large, every camera in a strip.
    const stage = $('stage');
    stage.dataset.identity = shared.participant.identity;
    const video = stage.querySelector('video');
    if (video.dataset.sid !== shared.track.sid) {
      shared.track.attach(video);
      video.dataset.sid = shared.track.sid;
    }
    stage.querySelector('figcaption').textContent = shared.participant.isLocal ? 'Your screen' : `${shared.participant.name ?? 'Someone'}'s screen`;
    place($('strip'), figures);
    $('grid').replaceChildren();
    $('pages').hidden = true;
  } else {
    const video = $('stage').querySelector('video');
    video.srcObject = null;
    delete video.dataset.sid;
    const grid = pageOf(figures, page);
    page = grid.page;
    $('grid').style.gridTemplateColumns = `repeat(${columns(grid.items.length)}, 1fr)`;
    place($('grid'), grid.items);
    $('strip').replaceChildren();
    const pages = pageCount(figures.length);
    $('pages').hidden = pages < 2;
    $('page-label').textContent = `Page ${page + 1} of ${pages}`;
    $('prev').disabled = page === 0;
    $('next').disabled = page === pages - 1;
  }
  $('presenter').hidden = !shared;
  $('grid').hidden = !!shared;

  const lp = room.localParticipant;
  const mic = lp.getPublication('microphone');
  $('mute').textContent = mic?.muted ? 'Unmute' : 'Mute';
  $('camera').textContent = lp.getPublication('camera') ? 'Stop camera' : 'Start camera';
  const mine = !!lp.getPublication('screen');
  $('share').textContent = mine ? 'Stop sharing' : 'Share screen';
  // One presenter at a time: the button is off while someone else shares.
  $('share').disabled = !!shared && !shared.participant.isLocal;
  syncMeters(everyone);
}

/** Puts the figures in a container, moving them only when the order changed. */
function place(container, figures) {
  const now = [...container.children];
  if (now.length !== figures.length || now.some((el, i) => el !== figures[i])) container.replaceChildren(...figures);
  // A video moved in the page pauses; start it again.
  for (const video of container.querySelectorAll('video')) if (video.paused) video.play().catch(() => {});
}

/** The tile of a participant, made once and brought up to date. */
function tile(p) {
  let fig = tiles.get(p.identity);
  if (!fig) {
    fig = document.createElement('figure');
    fig.className = 'tile';
    fig.dataset.identity = p.identity;
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    if (p.isLocal) video.className = 'mirror';
    const off = Object.assign(document.createElement('div'), { className: 'off' });
    const caption = document.createElement('figcaption');
    caption.append(Object.assign(document.createElement('span'), { className: 'quality' }), document.createElement('span'));
    fig.append(video, off, caption);
    tiles.set(p.identity, fig);
  }
  const [video, off, caption] = fig.children;
  const camera = p.getPublication('camera');
  const track = camera && !camera.muted ? camera.track : undefined;
  if (track && video.dataset.sid !== track.sid) {
    track.attach(video);
    video.dataset.sid = track.sid;
  }
  if (!track) {
    video.srcObject = null;
    delete video.dataset.sid;
  }
  video.hidden = !track;
  off.hidden = !!track;
  off.textContent = initials(p.name);
  caption.firstChild.dataset.quality = p.connectionQuality;
  caption.firstChild.title = `Connection: ${p.connectionQuality}`;
  caption.lastChild.textContent = (p.isLocal ? `${p.name ?? 'You'} (you)` : (p.name ?? p.identity)) + (p.getPublication('microphone')?.muted ? ' (muted)' : '');
  fig.classList.toggle('speaking', p.identity === speaker);
  if (p.identity === speaker) fig.dataset.speaking = 'true';
  else delete fig.dataset.speaking;
  return fig;
}

function initials(name) {
  return (name ?? '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

// --- the active speaker -------------------------------------------------------

// purpleUMe does not compute it: every unmuted microphone, yours too, goes
// through a Web Audio AnalyserNode, and speaker.js decides from the levels.
let audioContext;
const meters = new Map(); // identity -> { sid, source, analyser }

function syncMeters(everyone) {
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => {});
  const wanted = new Map();
  for (const p of everyone) {
    const mic = p.getPublication('microphone');
    if (mic?.track && !mic.muted) wanted.set(p.identity, mic.track);
  }
  for (const [identity, meter] of meters) {
    if (wanted.get(identity)?.sid !== meter.sid) {
      meter.source.disconnect();
      meters.delete(identity);
    }
  }
  for (const [identity, track] of wanted) {
    if (meters.has(identity)) continue;
    const source = audioContext.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser); // not to the speakers: the audio elements play the sound
    meters.set(identity, { sid: track.sid, source, analyser });
  }
}

let speakerState = initialSpeakerState;
const samples = new Float32Array(512);
setInterval(() => {
  if (!room) return;
  const raw = {};
  for (const [identity, { analyser }] of meters) {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += s * s;
    raw[identity] = Math.sqrt(sum / samples.length);
  }
  speakerState = nextSpeaker(speakerState, raw, performance.now());
  if (speakerState.speaker !== speaker) {
    speaker = speakerState.speaker;
    render();
  }
}, 150);

// --- the controls -------------------------------------------------------------

/** The device menus of the call; the SDK says when a device is plugged in or removed. */
async function fillCallMenus() {
  if (!room) return;
  const all = await navigator.mediaDevices.enumerateDevices();
  const using = (source) => room?.localParticipant.getPublication(source)?.track?.mediaStreamTrack.getSettings().deviceId ?? '';
  fill($('camera-select'), all.filter((d) => d.kind === 'videoinput'), using('camera'));
  fill($('microphone-select'), all.filter((d) => d.kind === 'audioinput'), using('microphone'));
}

/** One camera and one microphone at a time: a switch is unpublish, then publish from the new device. */
async function switchDevice(source, deviceId) {
  const lp = room.localParticipant;
  const muted = lp.getPublication(source)?.muted;
  if (lp.getPublication(source)) await lp.unpublish(source);
  if (source === 'camera') await lp.publishCamera({ deviceId });
  else await lp.publishMicrophone({ deviceId });
  if (muted) await lp.setMuted(source, true);
  render();
}

const run = (action) => () => action().catch((err) => note(describe(err)));

$('camera-select').onchange = run(() => switchDevice('camera', $('camera-select').value));
$('microphone-select').onchange = run(() => switchDevice('microphone', $('microphone-select').value));
$('mute').onclick = run(async () => {
  const mic = room.localParticipant.getPublication('microphone');
  if (mic) await room.localParticipant.setMuted('microphone', !mic.muted);
  render();
});
$('camera').onclick = run(async () => {
  const lp = room.localParticipant;
  if (lp.getPublication('camera')) await lp.unpublish('camera');
  else await lp.publishCamera({ deviceId: $('camera-select').value || undefined });
  render();
});
$('share').onclick = run(async () => {
  const lp = room.localParticipant;
  // When the presenter stops from the browser's own bar, the SDK unpublishes
  // the track and trackUnpublished draws the grid again.
  if (lp.getPublication('screen')) await lp.unpublish('screen');
  else await lp.publishScreen({ contentHint: 'detail' });
  render();
});
$('leave').onclick = run(() => room.disconnect());
$('play').onclick = run(async () => {
  await room.resumePlayback();
  $('play').hidden = true;
});
$('prev').onclick = () => {
  page -= 1;
  render();
};
$('next').onclick = () => {
  page += 1;
  render();
};

void startPreview();
