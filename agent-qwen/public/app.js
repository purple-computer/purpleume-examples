import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, agent, language } of the conversation, decided by the server
const LANGUAGES = { en: 'English', ja: '日本語', zh: '中文' };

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
function showTranscript({ text, segment, speaker, language }) {
  let line = lines.get(segment);
  if (!line) {
    line = document.createElement('li');
    lines.set(segment, line);
    $('transcript').append(line);
  }
  const mine = speaker === session.identity;
  line.className = mine ? 'you' : 'agent';
  if (typeof language === 'string') line.lang = language; // the right font for Japanese and Chinese
  line.textContent = `${mine ? 'You' : 'Agent'}: ${text}`; // text, never HTML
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
    $('language').textContent = LANGUAGES[session.language] ?? session.language;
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
      if (topic === 'transcript' && typeof body.text === 'string') showTranscript(body);
      // The agent follows the customer's language; the page can switch its own labels too.
      if (topic === 'agent.language' && typeof body.language === 'string') {
        $('language').textContent = LANGUAGES[body.language] ?? body.language;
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
