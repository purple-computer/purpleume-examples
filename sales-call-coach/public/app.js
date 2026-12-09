import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

// The invitation code travels in the fragment, which the browser never sends to a server.
const invite = new URLSearchParams(location.hash.slice(1)).get('invite');
let room;
let session; // { room, identity, coach?, invite? }, decided by the server

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// A new call for the salesperson, or the customer's seat in one.
async function firstToken() {
  session = invite
    ? await post('/api/join', { invite })
    : await post('/api/calls', { passcode: $('passcode').value });
  return session.token;
}

// When the SDK has to reconnect: a new token for the same call and identity.
async function getToken() {
  const again = invite
    ? await post('/api/join', { invite, identity: session.identity })
    : await post('/api/calls', { passcode: $('passcode').value, room: session.room });
  return again.token;
}

function tileFor(identity, label) {
  let tile = document.querySelector(`[data-identity="${CSS.escape(identity)}"]`);
  if (!tile) {
    tile = document.createElement('figure');
    tile.dataset.identity = identity;
    const caption = document.createElement('figcaption');
    caption.textContent = label; // text, never HTML
    tile.append(caption);
    $('grid').append(tile);
  }
  return tile;
}

function addLine(list, text) {
  const item = document.createElement('li');
  item.textContent = text; // text, never HTML
  $(list).prepend(item);
}

// Hints and the transcript arrive only on the salesperson's page: the coach
// addresses them to the salesperson's identity. Trust nobody else on these topics.
function onMessage({ payload, topic, from }) {
  if (!session.coach || from?.identity !== session.coach) return;
  let body;
  try { body = JSON.parse(payload); } catch { return; }
  if (topic === 'coach.hint' && typeof body.hint === 'string') addLine('hints', `${body.kind ?? 'hint'}: ${body.hint}`);
  if (topic === 'transcript' && typeof body.text === 'string') {
    addLine('transcript', `${body.speaker === session.identity ? 'You' : 'Customer'}: ${body.text}`);
  }
}

function reset(text) {
  room = undefined;
  $('grid').replaceChildren();
  $('controls').hidden = true;
  $('invite-box').hidden = true;
  $(invite ? 'customer-form' : 'seller-form').hidden = false;
  show(text);
}

async function join() {
  show('Connecting...');
  try {
    room = await Room.connect(await firstToken(), { getToken, messages: !invite });
    room.on('trackSubscribed', ({ participant, track }) => {
      const el = track.attach();
      if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(el);
      else { el.hidden = true; $('grid').append(el); }
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantJoined', ({ participant }) => {
      if (participant.identity === session.coach) $('coach-state').textContent = 'listening';
    });
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === session.coach) $('coach-state').textContent = 'not in the room';
      document.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
    });
    room.on('message', onMessage);
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('In the call'));
    room.on('disconnected', ({ reason }) => reset(`Left the call: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('seller-form').hidden = true;
    $('customer-form').hidden = true;
    $('controls').hidden = false;
    if (!invite) {
      $('invite').value = `${location.origin}/#invite=${encodeURIComponent(session.invite)}`;
      $('invite-box').hidden = false;
      $('coach').hidden = false;
      if (room.remoteParticipants.has(session.coach)) $('coach-state').textContent = 'listening';
    }
    show('In the call');

    const camera = await room.localParticipant.publishCamera();
    tileFor(room.localParticipant.identity, 'You').prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
}

$(invite ? 'customer-form' : 'seller-form').hidden = false;
$('seller-form').onsubmit = (e) => { e.preventDefault(); join(); };
$('customer-form').onsubmit = (e) => { e.preventDefault(); join(); };
$('leave').onclick = () => room?.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
