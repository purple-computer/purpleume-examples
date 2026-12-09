import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let me; // { identity, room, scorer } decided by the server

async function post(body) {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      role: $('role').value, ticket: $('ticket').value, name: $('name').value, passcode: $('passcode').value, ...body,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `token: HTTP ${res.status}`);
  return json;
}

// When the SDK has to reconnect: a new token for the same identity.
const getToken = async () => (await post({ identity: me.identity })).token;

function nameOf(identity) {
  if (identity === me.identity) return 'You';
  return room.remoteParticipants.get(identity)?.name || identity;
}

// The scorer sends both kinds of message to staff identities only, so a
// customer's page never receives them.
function showLine({ text, speaker }) {
  const item = document.createElement('li');
  item.textContent = `${nameOf(speaker)}: ${text}`; // text, never HTML
  $('lines').append(item);
}

function showTone({ label, score, average, reason, alert }) {
  const item = document.createElement('li');
  item.className = label;
  item.textContent = `${label} (${score > 0 ? '+' : ''}${score}): ${reason}`;
  $('tones').append(item);
  $('average').textContent = `${average > 0 ? '+' : ''}${average} over the last turns`;
  $('alert').hidden = !alert;
}

function reset(text) {
  room = undefined;
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('controls').hidden = true;
  $('step-in').hidden = true;
  $('unmute').hidden = true;
  $('join-form').hidden = false;
  $('join').disabled = false;
  show(text);
}

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  $('join').disabled = true;
  show('Connecting...');
  try {
    me = await post({});
    const role = $('role').value;
    room = await Room.connect(me.token, { getToken, messages: true });
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    // Anybody who may send messages can use any topic: trust only the scorer.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== me.scorer) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'transcript' && typeof body.text === 'string') showLine(body);
      if (topic === 'tone' && typeof body.label === 'string') showTone(body);
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`In the call for ticket ${$('ticket').value}`));
    room.on('disconnected', ({ reason }) => reset(`Left the call: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('join-form').hidden = true;
    $('controls').hidden = false;
    $('staff').hidden = role === 'customer';
    show(`In the call for ticket ${$('ticket').value}`);
    // A supervisor listens first and turns the microphone on to help.
    if (role === 'supervisor') $('step-in').hidden = false;
    else await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('step-in').onclick = async () => {
  $('step-in').hidden = true;
  await room.localParticipant.publishMicrophone();
  show(`In the call for ticket ${$('ticket').value}, speaking`);
};
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
