// The lesson page: joining, the two videos, Mute, Leave, and the board
// read-only while reconnecting. The Django view picked the room and the
// role; this code asks the token view and shows the lesson.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { createWhiteboard } from './whiteboard.js';

const $ = (selector) => document.querySelector(selector);
const data = (id) => JSON.parse(document.getElementById(id).textContent);
const lesson = { room: data('lesson-room'), role: data('lesson-role'), link: data('lesson-link') };

const ui = {
  joinForm: $('#join-form'),
  name: $('#name'),
  join: $('#join'),
  status: $('#status'),
  lesson: $('#lesson'),
  people: $('#people'),
  leave: $('#leave'),
  mute: $('#mute'),
  play: $('#play'),
};

/** @type {import('@purpleume/rtc').Room | null} */
let room = null;
let whiteboard = null;

// Django's CSRF protection stays on: the token view needs the csrftoken
// cookie's value in the X-CSRFToken header.
function csrfToken() {
  return document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';
}

/**
 * The token view decides the role: the signed-in tutor, or the holder of the
 * student link. The session keeps the identity, so a reconnect (getToken)
 * comes back as the same participant.
 */
async function getToken() {
  const res = await fetch(`/api/lessons/${encodeURIComponent(lesson.room)}/token/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-CSRFToken': csrfToken() },
    credentials: 'same-origin',
    body: JSON.stringify(lesson.role === 'student' ? { link: lesson.link, name: ui.name.value } : {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `token: HTTP ${res.status}`);
  return body.token;
}

function show(text) {
  ui.status.textContent = text;
}

function describe(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** The figure of one participant, made on first use. */
function tile(participant) {
  let el = ui.people.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`);
  if (!el) {
    el = document.createElement('figure');
    el.className = 'tile';
    el.dataset.identity = participant.identity;
    const off = document.createElement('div');
    off.className = 'off';
    off.textContent = 'Camera off';
    const caption = document.createElement('figcaption');
    const role = participant.identity.startsWith('tutor-') ? 'tutor' : 'student';
    caption.textContent = `${participant.name ?? participant.identity} ${participant.isLocal ? '(you) ' : ''}· ${role}`;
    el.append(off, caption);
    if (participant.isLocal) ui.people.prepend(el);
    else ui.people.append(el);
  }
  return el;
}

function showVideo(participant, track) {
  const el = tile(participant);
  el.querySelector('video')?.remove();
  const video = track.attach();
  video.muted = true;
  el.querySelector('.off').hidden = true;
  el.prepend(video);
}

function render() {
  const reconnecting = room?.state === 'reconnecting';
  whiteboard?.setReadOnly(!room || room.state !== 'connected');
  if (room) show(reconnecting ? 'Reconnecting: the board is read-only' : `In the lesson as the ${lesson.role}`);
  ui.play.hidden = !(room && room.playbackBlockedElements.length > 0);
  const mic = room?.localParticipant.getPublication('microphone');
  ui.mute.textContent = mic?.muted ? 'Unmute' : 'Mute';
}

async function join() {
  ui.join.disabled = true;
  show('Joining the lesson...');
  try {
    // messages: true opens the room's message channel, which carries the board.
    room = await Room.connect(await getToken(), { getToken, messages: true });
  } catch (err) {
    ui.join.disabled = false;
    return show(describe(err));
  }
  window.room = room; // for the browser console
  ui.joinForm.hidden = true;
  ui.lesson.hidden = false;
  whiteboard = createWhiteboard($('#whiteboard'), room, { identity: room.localParticipant.identity, roomName: lesson.room });
  window.lessonBoard = whiteboard; // for the browser console

  room.on('trackSubscribed', ({ participant, track }) => {
    if (track.kind === 'video') return showVideo(participant, track);
    const audio = track.attach();
    audio.hidden = true;
    tile(participant).append(audio);
  });
  room.on('trackUnsubscribed', ({ participant, track }) => {
    track.detach().forEach((el) => el.remove());
    if (track.kind === 'video') tile(participant).querySelector('.off').hidden = false;
  });
  room.on('participantJoined', ({ participant }) => tile(participant));
  room.on('participantLeft', ({ participant }) => ui.people.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove());
  for (const event of ['reconnecting', 'reconnected', 'playbackBlocked', 'trackMuted']) room.on(event, render);
  room.on('disconnected', ({ reason }) => {
    whiteboard?.destroy();
    whiteboard = null;
    room = null;
    ui.people.replaceChildren();
    ui.lesson.hidden = true;
    ui.joinForm.hidden = false;
    ui.join.disabled = false;
    show(`Left the lesson: ${reason}`);
  });

  tile(room.localParticipant);
  for (const p of room.remoteParticipants.values()) tile(p);
  render();
  // Publish the camera and the microphone once, when the lesson is joined.
  try {
    const camera = await room.localParticipant.publishCamera({ width: 640, height: 360 });
    showVideo(room.localParticipant, camera.track);
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    show(`Camera or microphone: ${describe(err)}`);
  }
  render();
}

ui.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void join();
});
ui.leave.addEventListener('click', () => void room?.disconnect());
ui.mute.addEventListener('click', async () => {
  const mic = room?.localParticipant.getPublication('microphone');
  if (mic) await room.localParticipant.setMuted('microphone', !mic.muted).catch((err) => show(describe(err)));
  render();
});
ui.play.addEventListener('click', () => void room?.resumePlayback().then(render));
window.addEventListener('pagehide', () => void room?.disconnect());

// The SDK has loaded.
ui.join.disabled = false;
