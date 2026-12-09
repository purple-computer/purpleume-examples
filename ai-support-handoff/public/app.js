import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let call; // { room, identity, agent } of this call, decided by the server

async function post(body) {
  const res = await fetch('/api/call', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// When the SDK has to reconnect: a new token for the same call.
async function getToken() {
  return (await post({ room: call.room, identity: call.identity })).token;
}

function caption({ text, speaker }) {
  const li = document.createElement('li');
  const mine = speaker === call.identity;
  li.className = mine ? 'customer' : '';
  li.textContent = `${mine ? 'You' : 'AI assistant'}: ${text}`; // text, never HTML
  $('transcript').append(li);
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('call').disabled = false;
  $('person').disabled = true;
  $('hangup').hidden = true;
  $('unmute').hidden = true;
  $('who').textContent = 'nobody yet';
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('call').disabled = true;
  show('Calling...');
  try {
    // The server picks a room and starts the AI agent there.
    call = await post({});
    room = await Room.connect(call.token, { getToken, messages: true });
    $('hangup').hidden = false;
    $('person').disabled = false;
    $('who').textContent = 'the AI assistant'; // say clearly that it is an AI
    show('Connected.');

    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity.startsWith('staff-')) show('The person from our team has left the call.');
    });

    // Anybody who may send messages can use any topic: trust only the AI agent.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== call.agent) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'transcript' && typeof body.text === 'string') caption(body);
      if (topic === 'support.state' && body.state === 'waiting') {
        $('who').textContent = 'the AI assistant, while a person from our team is on the way';
        $('person').disabled = true;
      }
      if (topic === 'support.state' && body.state === 'human') {
        $('who').textContent = `${body.name} from our team (the AI assistant only takes notes now)`;
        $('person').disabled = true;
        show('A person from our team has joined.');
      }
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`The call has ended: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

// "Talk to a person" goes to the AI agent only.
$('person').onclick = () => room.sendMessage('{}', { topic: 'support.human', to: [call.agent] })
  .then(() => { $('person').disabled = true; })
  .catch((err) => show(`Not sent: ${err.code ?? err.message}`));
$('hangup').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
