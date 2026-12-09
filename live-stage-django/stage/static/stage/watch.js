// The viewer's page: watching, raising a hand, and joining again on stage and back.
import { Room } from '@purpleume/rtc';

import { clearStage, drawStage, message, post, sleep, spendingLimit, watchRoom } from './stage.js';

const $ = (id) => document.getElementById(id);
const SPENDING_LIMIT_NOTE = 'The stream is not available right now: this site reached its monthly spending limit. Try again later.';

let room = null;
/** Where the server says this viewer is: audience, raised or stage. */
let place = 'audience';
let note = '';
// Every connection gets a new number. Work started for an older number stops
// as soon as it notices.
let generation = 0;
// The connection whose place is being polled, so that only one loop runs.
let polling = -1;

// With getToken, the SDK can fetch a new token when it has to reconnect. The
// server answers with a token for where the viewer is now.
async function getToken() {
  const res = await post('/api/token');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data.token;
}

function draw() {
  const watching = Boolean(room);
  let status = '';
  if (!watching && note === '') status = '';
  else if (room?.state === 'reconnecting') status = 'Reconnecting...';
  else if (watching && place === 'raised') status = 'Your hand is up. The host can bring you on stage.';
  $('status').textContent = [status, note].filter(Boolean).join(' ');
  $('join-form').hidden = watching;
  $('raise').hidden = !watching || place !== 'audience';
  $('lower').hidden = !watching || place !== 'raised';
  $('leave-stage').hidden = !watching || place !== 'stage';
  $('sound').hidden = !room || room.playbackBlockedElements.length === 0;
  if (room) drawStage($('stage-area'), room, 'Waiting for the host to go live.');
}

async function hangUp() {
  const r = room;
  room = null;
  clearStage($('stage-area'));
  if (r) await r.disconnect();
}

async function stopWith(why) {
  ++generation;
  await hangUp();
  note = why;
  $('watch').disabled = false;
  draw();
}

async function join() {
  const gen = ++generation;
  note = 'Connecting...';
  draw();
  const res = await post('/api/join', { name: $('name').value });
  const data = await res.json().catch(() => ({}));
  if (gen !== generation) return;
  if (!res.ok) return stopWith(data.error ?? `The server answered ${res.status}.`);
  await connect(gen, data.token, data.state);
}

/** Leaves the room and joins again with a token for where the viewer is now. */
async function rejoin(why) {
  const gen = ++generation;
  note = why;
  await hangUp();
  draw();
  const res = await post('/api/token');
  const data = await res.json().catch(() => ({}));
  if (gen !== generation) return;
  if (!res.ok) return stopWith(data.error ?? `The server answered ${res.status}.`);
  await connect(gen, data.token, data.state);
}

async function connect(gen, token, state) {
  let r;
  try {
    r = await Room.connect(token, { getToken });
  } catch (err) {
    if (gen !== generation) return;
    return stopWith(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
  }
  if (gen !== generation) return void r.disconnect();
  room = r;
  window.room = r; // for the browser console
  place = state;
  if (note === 'Connecting...') note = '';
  watchRoom(r, draw);
  r.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    // The room was closed because the purpleUMe account reached its spending
    // limit. It is not the host sending a guest back.
    if (spendingLimit(error)) return void stopWith(SPENDING_LIMIT_NOTE);
    if (reason === 'kicked' && place === 'stage') {
      // Moderation removed this guest: off the stage, then watch again.
      if (error?.reason === 'moderation') {
        void post('/api/leave-stage').then(() => rejoin('Your video was flagged by moderation, so you are back in the audience.'));
        return;
      }
      // The host sent this guest back. The server has already moved them to
      // the audience, so the next token is view-only.
      void rejoin('The host sent you back to the audience.');
      return;
    }
    void stopWith(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}.`);
  });
  draw();
  if (state === 'stage') {
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      note = 'You are on stage.';
    } catch (err) {
      if (gen !== generation) return;
      note = `Camera or microphone: ${message(err)}. Leave the stage and try again.`;
    }
    draw();
  }
  if (state !== 'audience') void poll(gen);
}

/**
 * While the hand is up or the viewer is on stage, ask where they are every 2
 * seconds. When the host brings them on stage, join again with a token that
 * can publish.
 */
async function poll(gen) {
  if (polling === gen) return;
  polling = gen;
  while (gen === generation && room && place !== 'audience') {
    await sleep(2000);
    if (gen !== generation) return;
    const res = await post('/api/me').catch(() => null);
    if (gen !== generation || !res?.ok) continue;
    const { state } = await res.json();
    if (gen !== generation) return;
    if (state === 'stage' && place === 'raised') return void rejoin('The host brought you on stage.');
    // On stage, the removal (the `disconnected` event) moves the page.
    if (state !== 'stage' && place === 'raised') {
      place = state;
      draw();
    }
  }
  if (polling === gen) polling = -1;
}

async function raiseHand(raised) {
  const res = await post('/api/hand', { raised });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) note = data.error ?? 'That did not work.';
  else {
    place = data.state;
    note = '';
    if (place === 'raised') void poll(generation);
  }
  draw();
}

$('join-form').onsubmit = (e) => {
  e.preventDefault();
  $('watch').disabled = true;
  void join();
};
$('raise').onclick = () => void raiseHand(true);
$('lower').onclick = () => void raiseHand(false);
$('leave-stage').onclick = async () => {
  const gen = ++generation;
  await hangUp();
  await post('/api/leave-stage');
  if (gen === generation) await rejoin('You left the stage.');
};
// Some browsers do not play sound until the user clicks something.
$('sound').onclick = () => void room?.resumePlayback().then(draw);
// Leaving the page leaves the room and turns the camera off.
addEventListener('pagehide', () => void room?.disconnect());
$('watch').disabled = false; // the SDK has loaded
