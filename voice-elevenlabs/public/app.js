import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, agent, name } of the conversation, decided by the server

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

// The server picks a new room and starts an agent there.
async function startConversation() {
  session = await post({});
  return session.token;
}

// When the SDK has to reconnect: a new token for the same conversation.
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
  line.textContent = `${mine ? 'You' : session.name}: ${text}`; // text, never HTML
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
    room = await Room.connect(await startConversation(), { getToken, messages: true });
    $('leave').hidden = false;
    $('name').textContent = session.name;
    show('Connected. Say something.');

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
      if (topic === 'transcript' && typeof body.text === 'string' && typeof body.segment === 'string') showTranscript(body);
      // The character that speaks: draw its picture (here, the first letter of its name).
      if (topic === 'agent.character' && typeof body.name === 'string') {
        $('name').textContent = body.name;
        $('avatar').textContent = body.name.slice(0, 1).toUpperCase();
      }
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected. Say something.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the conversation: ${reason}`); });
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
