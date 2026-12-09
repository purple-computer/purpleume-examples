// The host's page: the passcode, going live, the OBS settings, and who is on stage.
import { Room } from '@purpleume/rtc';

import { clearStage, drawStage, message, post, sleep, spendingLimit, watchRoom } from './stage.js';

const $ = (id) => document.getElementById(id);
const SPENDING_LIMIT_NOTE =
  'The room was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then reload the page.';

/** null while loading, then true or false. */
let signedIn = null;
let room = null;
let note = '';
let hands = [];
let guests = [];
// Each sign-in starts a new number; loops of an earlier one stop.
let session = 0;

async function getToken() {
  const res = await post('/api/host/token');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data.token;
}

async function errorOf(res) {
  return (await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`;
}

function person(p, label, path) {
  const li = document.createElement('li');
  li.append(p.name || 'Guest');
  const inRoom = room && [...room.remoteParticipants.values()].some((r) => r.identity === p.identity);
  if (p.identity && !inRoom) {
    const joining = document.createElement('span');
    joining.className = 'note';
    joining.textContent = ' (joining)';
    li.append(joining);
  }
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = () => void act(path, p.id);
  li.append(' ', button);
  return li;
}

function list(el, people, label, path, none) {
  if (people.length === 0) {
    const li = document.createElement('li');
    li.className = 'note';
    li.textContent = none;
    el.replaceChildren(li);
    return;
  }
  el.replaceChildren(...people.map((p) => person(p, label, path)));
}

function draw() {
  $('sign-in').hidden = signedIn !== false;
  $('console').hidden = signedIn !== true;
  const live = room ? room.localParticipant.publications.size > 0 : false;
  let status = '';
  if (signedIn === null) status = 'Loading...';
  else if (signedIn && !room && !note) status = 'Connecting...';
  else if (signedIn && room) status = live ? 'You are live.' : 'You are not live. Go live with the camera, or broadcast from OBS.';
  $('status').textContent = [status, note].filter(Boolean).join(' ');
  if (signedIn !== true) return;
  $('go-live').hidden = !room || live;
  $('stop-camera').hidden = !room || !live;
  $('sound').hidden = !room || room.playbackBlockedElements.length === 0;
  if (room) drawStage($('stage-area'), room, 'Nobody is on stage.');
  list($('hands'), hands, 'Bring on stage', '/api/host/bring', 'None.');
  list($('guests'), guests, 'Send back', '/api/host/send-back', 'No guests.');
}

// Raised hands and the stage, every 2 seconds. A 401 means "not signed in".
async function pollStage(s) {
  while (s === session) {
    const res = await post('/api/host/stage').catch(() => null);
    if (s !== session) return;
    if (res?.status === 401) return signOut();
    if (res && !res.ok && signedIn === null) {
      // A missing setting, for example: say what the server said.
      note = await errorOf(res);
      return signOut();
    }
    if (res?.ok) {
      const data = await res.json();
      if (s !== session) return;
      hands = data.hands;
      guests = data.stage;
      if (signedIn !== true) {
        signedIn = true;
        void connect(s);
      }
      draw();
    }
    await sleep(2000);
  }
}

// Joins the room as soon as the host is signed in: to see the guests, and to
// go live with the camera.
async function connect(s) {
  let r;
  try {
    r = await Room.connect(await getToken(), { getToken });
  } catch (err) {
    if (s === session) {
      note = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
      draw();
    }
    return;
  }
  if (s !== session) return void r.disconnect();
  room = r;
  window.room = r; // for the browser console
  watchRoom(r, draw);
  r.on('disconnected', ({ reason, error }) => {
    if (s !== session) return;
    note = spendingLimit(error)
      ? SPENDING_LIMIT_NOTE
      : `Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}. Reload the page to join again.`;
    clearStage($('stage-area'));
    room = null;
    draw();
  });
  draw();
}

/** Stops the loops, leaves the room, and shows the sign-in form. */
function signOut() {
  ++session;
  const r = room;
  room = null;
  clearStage($('stage-area'));
  void r?.disconnect();
  signedIn = false;
  $('whip').hidden = true;
  $('obs').hidden = false;
  draw();
}

function start() {
  const s = ++session;
  signedIn = null;
  draw();
  void pollStage(s);
}

async function act(path, viewer) {
  const res = await post(path, { viewer });
  note = res.ok ? '' : await errorOf(res);
  draw();
}

$('sign-in').onsubmit = async (e) => {
  e.preventDefault();
  const res = await post('/api/host/sign-in', { passcode: $('passcode').value });
  if (!res.ok) {
    note = await errorOf(res);
    return draw();
  }
  $('passcode').value = '';
  note = '';
  start();
};
$('go-live').onclick = async () => {
  if (!room) return;
  try {
    await room.localParticipant.publishCamera();
    await room.localParticipant.publishMicrophone();
    note = '';
  } catch (err) {
    note = `Camera or microphone: ${message(err)}`;
  }
  draw();
};
$('stop-camera').onclick = async () => {
  if (!room) return;
  await room.localParticipant.unpublish('camera');
  await room.localParticipant.unpublish('microphone');
  draw();
};
$('obs').onclick = async () => {
  const res = await post('/api/host/whip');
  if (!res.ok) {
    note = `The server answered ${res.status}.`;
    return draw();
  }
  const whip = await res.json();
  $('whip-hours').textContent = String(whip.hours);
  $('whip-server').value = whip.server;
  $('whip-token').value = whip.token;
  $('whip').hidden = false;
  $('obs').hidden = true;
};
for (const id of ['whip-server', 'whip-token']) $(id).onfocus = (e) => e.target.select();
$('sound').onclick = () => void room?.resumePlayback().then(draw);
$('sign-out').onclick = () => void post('/api/host/sign-out').then(() => signOut());
addEventListener('pagehide', () => void room?.disconnect());

start();
