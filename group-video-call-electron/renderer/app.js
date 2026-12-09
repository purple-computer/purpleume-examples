// The page of the desktop app: meeting links, the lobby, then the meeting.
// It runs in Electron's renderer with the same Web SDK as a browser page;
// `window.desktop` (preload.cjs) is its only way to the main process.
import { PurpleumeError, Room } from '../node_modules/@purpleume/rtc/dist/index.js';

import { columns, pageCount, pageOf } from './layout.js';
import { initialSpeakerState, nextSpeaker } from './speaker.js';

const $ = (id) => document.getElementById(id);
const desktop = window.desktop;

let meetingId;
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
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  // Errors from the main process arrive wrapped by ipcRenderer.invoke.
  return String(err?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

// --- meeting links --------------------------------------------------------------

const ID = /^[a-km-np-z2-9]{10}-[0-9a-f]{12}$/;

/** The meeting id in a pasted link (groupcall://m/<id>), or the id itself. */
function idFrom(text) {
  const value = text.trim();
  const id = ID.test(value) ? value : value.match(/\/m\/([^/?#\s]+)/)?.[1];
  return id && ID.test(id) ? id : null;
}

/** Shows the lobby of a meeting, unless a meeting is going on. */
function openMeeting(id) {
  if (room) return note('Leave this meeting before you open another one.');
  meetingId = id;
  note('');
  $('home').hidden = true;
  $('meeting').hidden = false;
  $('lobby').hidden = false;
  $('join').disabled = false;
  void startPreview();
}

function showHome() {
  stopPreview();
  meetingId = undefined;
  $('meeting').hidden = true;
  $('home').hidden = false;
}

$('open-form').onsubmit = (event) => {
  event.preventDefault();
  const id = idFrom($('link').value);
  if (id) openMeeting(id);
  else note('That is not a meeting link of this app.');
};

$('create-form').onsubmit = async (event) => {
  event.preventDefault();
  note('');
  try {
    const { id, link } = await desktop.createMeeting($('passcode').value);
    $('meeting-link').textContent = link;
    $('meeting-link').dataset.id = id;
    $('create-form').hidden = true;
    $('created').hidden = false;
  } catch (err) {
    note(describe(err));
  }
};
$('copy').onclick = () => navigator.clipboard.writeText($('meeting-link').textContent).then(() => ($('copy').textContent = 'Copied'), (err) => note(err.message));
$('open-created').onclick = () => openMeeting($('meeting-link').dataset.id);
$('back').onclick = showHome;

// A link clicked in a browser or a chat app opens the app with it.
desktop.onOpenMeeting(openMeeting);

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
    await desktop.joinMeeting(meetingId, $('name').value);
    await join({ cameraId: $('lobby-camera').value, microphoneId: $('lobby-microphone').value });
  } catch (err) {
    note(describe(err));
    $('join').disabled = false;
  }
};

// --- joining ------------------------------------------------------------------

async function join({ cameraId, microphoneId }) {
  stopPreview();
  // Called to join and again when a reconnect needs a fresh token. The main
  // process asks the meeting server with the ticket it got for the name.
  const id = meetingId;
  const getToken = () => desktop.token(id);
  room = await Room.connect(await getToken(), { getToken });
  desktop.setInCall(true);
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
  desktop.setInCall(false);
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

// The main process asks the page to leave before it closes the window.
desktop.onLeave(async () => {
  await room?.disconnect().catch(() => {});
  desktop.left();
});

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
$('share').onclick = async () => {
  const lp = room.localParticipant;
  try {
    if (lp.getPublication('screen')) {
      await lp.unpublish('screen');
    } else {
      if ((await desktop.screenAccess()) === 'denied') {
        return note('Allow this app in System Settings > Privacy & Security > Screen Recording, then restart it.');
      }
      choice = undefined;
      // The main process answers the screen request with the source picked below.
      await lp.publishScreen({ contentHint: 'detail' });
    }
  } catch (err) {
    // Cancel in the picker rejects publishScreen: nothing to say then.
    if (choice !== null) note(`Screen: ${describe(err)}`);
  }
  render();
};

// --- the screen picker --------------------------------------------------------

// The main process sends the screens and windows when the SDK asks for a
// screen (publishScreen); whatever happens, it gets exactly one answer.
let answered = true;
let choice = null;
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
$('leave').onclick = run(() => room.disconnect());
$('prev').onclick = () => {
  page -= 1;
  render();
};
$('next').onclick = () => {
  page += 1;
  render();
};

// Started from a meeting link: straight to its lobby.
const first = await desktop.pendingMeeting();
if (first) openMeeting(first);
