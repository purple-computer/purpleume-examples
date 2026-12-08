import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let agentIdentity = 'agent';
let identity = '';

// The server decides the identity; it also sends the agent into the room.
async function getToken() {
  const res = await fetch('/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  identity = body.identity;
  agentIdentity = body.agent;
  return body.token;
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('join').disabled = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
  $('agent').textContent = 'not in the room';
}

function addLine(text, mine) {
  const line = document.createElement('li');
  line.className = mine ? 'you' : 'agent';
  line.textContent = `${mine ? 'You' : 'Agent'}: ${text}`; // text, never HTML
  $('transcript').append(line);
}

$('join').onclick = async () => {
  $('join').disabled = true;
  show('Connecting...');
  try {
    // With getToken, the SDK can fetch a new token when it has to reconnect.
    room = await Room.connect(await getToken(), { getToken, messages: true });
    $('leave').hidden = false;
    show(`Joined as ${identity}. Say something.`);
    if (room.remoteParticipants.has(agentIdentity)) $('agent').textContent = 'in the room';

    // The agent's voice arrives here, like any participant's microphone.
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantJoined', ({ participant }) => {
      if (participant.identity === agentIdentity) $('agent').textContent = 'in the room';
    });
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === agentIdentity) $('agent').textContent = 'not in the room';
    });

    // Anybody who may send messages can use any topic: trust only the agent.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== agentIdentity) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') $('agent').textContent = body.state;
      if (topic === 'transcript' && typeof body.text === 'string' && body.final) addLine(body.text, body.speaker === identity);
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`Joined as ${identity}. Say something.`));
    room.on('disconnected', ({ reason, error }) => {
      reset();
      // error.reason is the server's word for why it removed you or closed the room.
      show(error?.reason === 'spending_limit'
        ? 'The room was closed: the account reached its spending limit.'
        : `Left the room: ${reason}`);
    });
    // Some browsers do not play sound until the user clicks something.
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));
  }
};

$('leave').onclick = () => room.disconnect();

$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
