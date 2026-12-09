// The host's page at /host: sign-in, going live, the OBS settings, raised
// hands and the stage.
import { Room } from '@purpleume/rtc';

import { message, post, showStage, sleep, spendingLimit } from './stage-view.js';

const $ = (id) => document.getElementById(id);

const SPENDING_LIMIT_NOTE =
  'The room was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then reload the page.';

let room = null;
let note = '';
// Bumped on sign-out: the loops and the connection of the session stop.
let session = 0;

async function getToken() {
  const res = await post('/api/host/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

function alertText(text) {
  $('alert').textContent = text;
  $('alert').hidden = !text;
}

function update() {
  const live = room ? room.localParticipant.publications.size > 0 : false;
  $('go-live').hidden = !room || live;
  $('stop-camera').hidden = !room || !live;
  $('sound').hidden = !room || room.playbackBlockedElements.length === 0;
  const text = !room ? (note ? '' : 'Connecting...') : live ? 'You are live.' : 'You are not live. Go live with the camera, or broadcast from OBS.';
  $('status').textContent = [text, note].filter(Boolean).join(' ');
}

function showSignIn(text = '') {
  ++session;
  void room?.disconnect();
  room = null;
  $('console').hidden = true;
  $('sign-in').hidden = false;
  $('whip').hidden = true;
  $('show-whip').hidden = false;
  alertText(text);
}

/** Raised hands and the stage, every 2 seconds. A 401 means "not signed in". */
async function pollStage(s) {
  let first = true;
  while (s === session) {
    const res = await post('/api/host/stage').catch(() => null);
    if (s !== session) return;
    if (res?.status === 401) return showSignIn();
    if (res && !res.ok && first) {
      // A missing setting, for example: say what the server said.
      return showSignIn((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    }
    if (res?.ok) {
      const { hands, stage } = await res.json();
      if (first) startConsole(s);
      first = false;
      drawPeople(hands, stage);
    }
    await sleep(2000);
  }
}

function drawPeople(hands, stage) {
  const inRoom = new Set(room ? [...room.remoteParticipants.values()].map((p) => p.identity) : []);
  const item = (p, label, path, extra = '') => {
    const li = document.createElement('li');
    li.dataset.viewer = p.id;
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', () => void act(path, p.id));
    li.append(`${p.name || 'Guest'}${extra} `, button);
    return li;
  };
  const empty = (text) => Object.assign(document.createElement('li'), { className: 'note', textContent: text });
  $('hands').replaceChildren(...(hands.length ? hands.map((p) => item(p, 'Bring on stage', '/api/host/bring')) : [empty('None.')]));
  $('guests').replaceChildren(
    ...(stage.length
      ? stage.map((p) => item(p, 'Send back', '/api/host/send-back', p.identity && !inRoom.has(p.identity) ? ' (joining)' : ''))
      : [empty('No guests.')]),
  );
}

/** Joins the room once signed in: to see the guests, and to go live with the camera. */
async function startConsole(s) {
  $('sign-in').hidden = true;
  $('console').hidden = false;
  alertText('');
  note = '';
  update();
  try {
    const r = await Room.connect(await getToken(), { getToken });
    if (s !== session) return void r.disconnect();
    room = r;
    r.on('disconnected', ({ reason, error }) => {
      if (room !== r) return;
      note = spendingLimit(error)
        ? SPENDING_LIMIT_NOTE
        : `Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}. Reload the page to join again.`;
      room = null;
      update();
    });
    showStage(r, $('grid'), 'Nobody is on stage.', update);
  } catch (err) {
    if (s === session) note = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
  }
  update();
}

async function act(path, viewer) {
  const res = await post(path, { viewer });
  note = res.ok ? '' : ((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
  update();
}

$('go-live').addEventListener('click', async () => {
  if (!room) return;
  try {
    await room.localParticipant.publishCamera();
    await room.localParticipant.publishMicrophone();
    note = '';
  } catch (err) {
    note = `Camera or microphone: ${message(err)}`;
  }
  update();
});

$('stop-camera').addEventListener('click', async () => {
  if (!room) return;
  await room.localParticipant.unpublish('camera');
  await room.localParticipant.unpublish('microphone');
  update();
});

$('show-whip').addEventListener('click', async () => {
  const res = await post('/api/host/whip');
  if (!res.ok) {
    note = `The server answered ${res.status}.`;
    return update();
  }
  const whip = await res.json();
  $('whip-server').value = whip.server;
  $('whip-token').value = whip.token;
  $('whip-hours').textContent = String(whip.hours);
  $('whip').hidden = false;
  $('show-whip').hidden = true;
});
for (const id of ['whip-server', 'whip-token']) $(id).addEventListener('focus', (e) => e.target.select());

$('sound').addEventListener('click', () => void room?.resumePlayback().then(update));

$('sign-out').addEventListener('click', async () => {
  await post('/api/host/sign-out');
  showSignIn();
});

$('sign-in').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await post('/api/host/sign-in', { passcode: $('passcode').value });
  if (!res.ok) return alertText((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
  $('passcode').value = '';
  void pollStage(++session);
});

window.addEventListener('pagehide', () => void room?.disconnect());

// Signed in already (the cookie lasts 12 hours)? The first stage request says.
void pollStage(++session);
