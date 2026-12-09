import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, agent } of the call, decided by the server

async function post(body) {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// The server picks a new room and starts an agent there for the signed-in customer.
async function startCall() {
  session = await post({});
  return session.token;
}

// When the SDK has to reconnect: a new token for the same call.
async function getToken() {
  return (await post({ room: session.room, identity: session.identity })).token;
}

const lines = new Map(); // segment -> <li>, so a growing answer replaces its line
function showTranscript({ text, segment, speaker }) {
  let line = lines.get(segment);
  if (!line) {
    line = document.createElement('li');
    lines.set(segment, line);
    $('transcript').append(line);
  }
  const mine = speaker === session.identity;
  line.className = mine ? 'you' : 'agent';
  line.textContent = `${mine ? 'You' : 'Agent'}: ${text}`; // text, never HTML
}

// A result card next to the spoken answer, so a wrong date is seen before the yes.
function showCard(c) {
  const el = document.createElement('p');
  el.className = 'card';
  if (c.kind === 'order') el.textContent = `Order ${c.order_id}: ${c.item}, ${c.status}, delivery ${c.delivery}`;
  else if (c.kind === 'booking') el.textContent = c.status === 'booked' ? `Booked: ${c.slot}` : `Proposed: ${c.slot} (say yes to book it)`;
  else if (c.kind === 'slots') el.textContent = `Free slots: ${c.slots.join(', ') || 'none'}`;
  else return;
  $('cards').prepend(el);
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('join').disabled = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
  $('agent').textContent = 'not in the room';
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Starting...');
  try {
    room = await Room.connect(await startCall(), { getToken, messages: true });
    $('leave').hidden = false;
    show('Connected. Say what you need.');

    // The agent's voice arrives like any participant's microphone.
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === session.agent) $('agent').textContent = 'not in the room';
    });

    // Anybody who may send messages can use any topic: trust only the agent.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== session.agent) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') $('agent').textContent = body.state;
      if (topic === 'transcript' && typeof body.text === 'string') showTranscript(body);
      if (topic === 'result') showCard(body);
      if (topic === 'handoff') $('handoff').hidden = false;
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected. Say what you need.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`The call ended: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
