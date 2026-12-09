import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let room;
let session; // { room, identity, describer } of the session, decided by the server
let microphone;
let holding = false;

async function post(body) {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `token: HTTP ${res.status}`);
  return json;
}

// When the SDK has to reconnect: a new token for the same session.
const getToken = async () => (await post({ room: session.room, identity: session.identity })).token;

// Questions go to the describer only. Right after joining, the message
// connection may still be opening: try again for a few seconds.
async function ask(body) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await room.sendMessage(JSON.stringify(body), { topic: 'describe.ask', to: [session.describer] });
      return;
    } catch (err) {
      if (!(err instanceof PurpleumeError) || err.code !== 'not_connected' || attempt >= 4) throw err;
      await sleep(1000);
    }
  }
}

// Hold to ask: the microphone is open only while the button is held.
async function startAsking() {
  if (holding || !microphone) return;
  holding = true;
  $('ask').textContent = 'Listening... let go to send';
  await room.localParticipant.setMuted(microphone, false);
  await ask({ state: 'start' });
}

async function stopAsking() {
  if (!holding) return;
  holding = false;
  $('ask').textContent = 'Hold to ask';
  navigator.vibrate?.(40); // the question is on its way
  await ask({ state: 'end' });
  await room.localParticipant.setMuted(microphone, true);
}

const fail = (err) => show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
$('ask').addEventListener('pointerdown', (e) => { e.preventDefault(); startAsking().catch(fail); });
for (const name of ['pointerup', 'pointercancel', 'pointerleave']) $('ask').addEventListener(name, () => stopAsking().catch(fail));
// Space or Enter on the focused button works like holding it.
$('ask').addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startAsking().catch(fail); } });
$('ask').addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stopAsking().catch(fail); } });

$('typed').onsubmit = (e) => {
  e.preventDefault();
  const text = $('question').value.trim();
  if (!text) return;
  $('question').value = '';
  ask({ text }).catch(fail);
};

function addLine(text, mine) {
  const item = document.createElement('li');
  item.className = mine ? 'you' : 'agent';
  item.textContent = `${mine ? 'You' : 'Describer'}: ${text}`; // text, never HTML
  $('transcript').prepend(item);
  if (!mine) $('answer').textContent = text; // the screen reader reads the new answer
}

function reset(text) {
  room = undefined;
  microphone = undefined;
  holding = false;
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('session').hidden = true;
  $('start').hidden = false;
  $('join').disabled = false;
  $('ask').disabled = true;
  show(text);
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Starting...');
  try {
    session = await post({});
    room = await Room.connect(session.token, { getToken, messages: true });
    room.on('trackSubscribed', ({ track }) => { if (track.kind === 'audio') document.body.append(track.attach()); });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === session.describer) $('state').textContent = 'not in the room';
    });
    // Anybody who may send messages can use any topic: trust only the describer.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== session.describer) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') $('state').textContent = body.state;
      if (topic === 'transcript' && typeof body.text === 'string') addLine(body.text, body.speaker === session.identity);
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected'));
    room.on('disconnected', ({ reason }) => reset(`Stopped: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('start').hidden = true;
    $('session').hidden = false;
    // The back camera of a phone; a laptop uses the camera it has.
    const camera = await room.localParticipant.publishCamera({ facingMode: 'environment' });
    camera.track.attach($('preview'));
    microphone = await room.localParticipant.publishMicrophone();
    await room.localParticipant.setMuted(microphone, true); // until the button is held
    $('ask').disabled = false;
    $('ask').focus();
    show('Connected. Hold the button and ask.');
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
