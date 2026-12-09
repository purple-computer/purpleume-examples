import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let call; // { room, identity, receptionist } of the lobby, decided by the server
let current; // the room the caller is in now: the lobby, then the team's room

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// When the SDK has to reconnect: a new token for the room the caller is in.
async function getToken() {
  return (await post('/api/call', { room: current, identity: call.identity })).token;
}

function caption({ text, speaker }) {
  const li = document.createElement('li');
  const mine = speaker === call.identity;
  li.className = mine ? 'you' : '';
  li.textContent = `${mine ? 'You' : 'Receptionist'}: ${text}`; // text, never HTML
  $('transcript').append(li);
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('call').disabled = false;
  $('hangup').hidden = true;
  $('unmute').hidden = true;
  $('who').textContent = 'nobody yet';
}

async function join(token, onMessage) {
  const r = await Room.connect(token, { getToken, messages: true });
  room = r;
  room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
  room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
  room.on('participantJoined', ({ participant }) => {
    if (participant.identity.startsWith('staff-')) {
      $('who').textContent = participant.name || 'our team';
      show('Connected to a person from our team.');
    }
  });
  if (onMessage) room.on('message', onMessage);
  room.on('reconnecting', () => show('Reconnecting...'));
  room.on('disconnected', ({ reason }) => {
    if (r !== room) return; // the lobby, left for the team's room
    reset();
    show(`The call has ended: ${reason}`);
  });
  room.on('playbackBlocked', () => { $('unmute').hidden = false; });
  await room.localParticipant.publishMicrophone();
}


// Messages in the lobby. Anybody who may send messages can use any topic:
// trust only the receptionist.
async function lobbyMessage({ payload, topic, from }) {
  if (from?.identity !== call.receptionist) return;
  let body;
  try { body = JSON.parse(payload); } catch { return; }
  if (topic === 'transcript' && typeof body.text === 'string') caption(body);
  if (topic === 'agent.state' && typeof body.state === 'string') show(`The receptionist is ${body.state}.`);
  if (topic === 'reception.closed') $('message-form').hidden = false;
  if (topic === 'reception.route' && typeof body.token === 'string') {
    // Leave the lobby and join the team's room with the token the server minted for it.
    show(`Putting you through to ${body.team}...`);
    const lobby = room;
    room = undefined;
    await lobby.disconnect();
    current = body.room;
    $('who').textContent = `the ${body.team} team (waiting for someone to pick up)`;
    try {
      await join(body.token);
      show(`Waiting for someone from ${body.team}.`);
    } catch (err) {
      reset();
      show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
    }
  }
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('call').disabled = true;
  show('Calling...');
  try {
    // The server picks a lobby room and starts a receptionist there.
    call = await post('/api/call', {});
    current = call.room;
    await join(call.token, lobbyMessage);
    $('hangup').hidden = false;
    $('who').textContent = 'the receptionist';
    show('Connected. The receptionist greets you in a moment.');
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('message-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await post('/api/message', { identity: call.identity, text: $('message').value });
    $('message-form').hidden = true;
    show('Thank you. We will get back to you.');
    await room.disconnect();
  } catch (err) {
    show(err.message);
  }
};
$('hangup').onclick = () => room?.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
