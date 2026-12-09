// The viewer's page: watching, raising a hand, and joining again on stage and
// back. The browser SDK comes from /rtc.js, which the server serves from
// node_modules.
import { Room } from '/rtc.js';

import { message, post, showStage, sleep, spendingLimit } from './stage-view.js';

const $ = (id) => document.getElementById(id);

const SPENDING_LIMIT_NOTE = 'The stream is not available right now: this site reached its monthly spending limit. Try again later.';

// Every connection gets a new number. Work started for an older number stops
// as soon as it notices.
let generation = 0;
let room = null;
/** Where the server says this viewer is: audience, raised or stage. */
let place = 'audience';
let watching = false;
let note = '';
/** True while the join form is shown: before watching, and after a stop. */
let stoppedForm = true;
/** The connection whose page is asking /api/me, so that it asks only once. */
let pollingFor = -1;

// With getToken, the SDK fetches a new token itself when it has to reconnect.
// The server answers with a token for where the viewer is now.
async function getToken() {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

/** The buttons and the status line, from the state above. */
function update() {
  $('join').hidden = !stoppedForm;
  $('raise').hidden = !watching || place !== 'audience';
  $('lower').hidden = !watching || place !== 'raised';
  $('leave-stage').hidden = !watching || place !== 'stage';
  $('sound').hidden = !room || room.playbackBlockedElements.length === 0;
  let text = '';
  if (!watching && !stoppedForm) text = 'Connecting...';
  else if (watching && room?.state === 'reconnecting') text = 'Reconnecting...';
  else if (watching && place === 'raised') text = 'Your hand is up. The host can bring you on stage.';
  $('status').textContent = [text, note].filter(Boolean).join(' ');
  document.body.dataset.place = watching ? place : 'none';
}
async function hangUp() {
  const r = room;
  room = null;
  watching = false;
  if (r) await r.disconnect();
}

async function join(name) {
  const gen = ++generation;
  stoppedForm = false;
  note = '';
  update();
  const res = await post('/api/join', { name });
  const body = await res.json().catch(() => ({}));
  if (gen !== generation) return;
  if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
  await connect(gen, body.token, body.state);
}

/** Leaves the room and joins again with a token for where the viewer is now. */
async function rejoin(why) {
  const gen = ++generation;
  note = why;
  await hangUp();
  update();
  const res = await post('/api/token');
  const body = await res.json().catch(() => ({}));
  if (gen !== generation) return;
  if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
  await connect(gen, body.token, body.state);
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
  place = state;
  watching = true;
  showStage(r, $('grid'), 'Waiting for the host to go live.', update);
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
  update();

  if (state === 'stage') {
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      note = 'You are on stage.';
    } catch (err) {
      if (gen !== generation) return;
      note = `Camera or microphone: ${message(err)}. Leave the stage and try again.`;
    }
    update();
  }
  if (state !== 'audience') void poll(gen);
}

async function stopWith(why) {
  ++generation;
  await hangUp();
  note = why;
  stoppedForm = true;
  $('grid').replaceChildren();
  update();
}

// While the hand is up or the viewer is on stage, ask where they are every 2
// seconds. When the host brings them on stage, join again with a token that
// can publish. On stage, the removal (the `disconnected` event) moves the page.
async function poll(gen) {
  if (pollingFor === gen) return;
  pollingFor = gen;
  while (gen === generation && place !== 'audience') {
    await sleep(2000);
    if (gen !== generation) return;
    const res = await post('/api/me').catch(() => null);
    if (gen !== generation || !res?.ok) continue;
    const { state } = await res.json();
    if (gen !== generation) return;
    if (state === 'stage' && place === 'raised') return void rejoin('The host brought you on stage.');
    if (state !== 'stage' && place === 'raised' && state !== place) {
      place = state;
      update();
    }
  }
  if (pollingFor === gen) pollingFor = -1;
}

async function raiseHand(raised) {
  const res = await post('/api/hand', { raised });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    note = body.error ?? 'That did not work.';
    return update();
  }
  const wasAudience = place === 'audience';
  place = body.state;
  update();
  if (wasAudience && place === 'raised') void poll(generation);
}

async function leaveStage() {
  const gen = ++generation;
  await hangUp();
  await post('/api/leave-stage');
  if (gen === generation) await rejoin('You left the stage.');
}

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  void join($('name').value);
});
$('raise').addEventListener('click', () => void raiseHand(true));
$('lower').addEventListener('click', () => void raiseHand(false));
$('leave-stage').addEventListener('click', () => void leaveStage());
$('sound').addEventListener('click', () => void room?.resumePlayback().then(update));
// Leaving the page leaves the room and turns the camera off.
window.addEventListener('pagehide', () => {
  ++generation;
  void room?.disconnect();
});
update();
