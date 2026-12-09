import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, agent } of the conversation, decided by the server
let facing = 'environment'; // the back camera on phones, to point it at things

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

// When the SDK has to reconnect: a new token for the same conversation.
const getToken = async () => (await post({ room: session.room, identity: session.identity })).token;

const lines = new Map(); // segment -> <li>, so a growing line replaces itself
function showTranscript({ text, segment, final, speaker }) {
  let line = lines.get(segment);
  if (!line) {
    line = document.createElement('li');
    lines.set(segment, line);
    $('transcript').append(line);
  }
  const mine = speaker === session.identity;
  line.className = `${mine ? 'you' : 'agent'}${final ? '' : ' partial'}`;
  line.textContent = `${mine ? 'You' : 'Assistant'}: ${text}`; // text, never HTML
}

// What the agent sees: the newest video this page publishes.
async function showVideo(kind) {
  const pub = kind === 'screen'
    ? await room.localParticipant.publishScreen()
    : await room.localParticipant.publishCamera({ facingMode: facing });
  $('preview').srcObject = new MediaStream([pub.track.mediaStreamTrack]);
  await $('preview').play().catch(() => {});
  return pub;
}

function reset(text) {
  room = undefined;
  lines.clear();
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('preview').srcObject = null;
  $('controls').hidden = true;
  $('unmute').hidden = true;
  $('start').hidden = false;
  $('join').disabled = false;
  $('agent').textContent = 'not in the room';
  show(text);
}

$('start').onsubmit = async (event) => {
  event.preventDefault();
  $('join').disabled = true;
  show('Starting...');
  try {
    session = await post({});
    room = await Room.connect(session.token, { getToken, messages: true });
    // The agent's voice arrives like any participant's microphone.
    room.on('trackSubscribed', ({ track }) => { if (track.kind === 'audio') document.body.append(track.attach()); });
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
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected. Show something and ask.'));
    room.on('disconnected', ({ reason }) => reset(`Stopped: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('start').hidden = true;
    $('controls').hidden = false;
    await showVideo('camera');
    await room.localParticipant.publishMicrophone();
    show('Connected. Show something and ask.');
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('flip').onclick = async () => {
  facing = facing === 'environment' ? 'user' : 'environment';
  await room.localParticipant.unpublish('camera');
  await showVideo('camera');
};
// Screen sharing works in desktop browsers; the agent then looks at the screen.
$('screen').onclick = async () => {
  try {
    await room.localParticipant.unpublish('camera');
    const pub = await showVideo('screen');
    room.on('trackUnpublished', function back({ publication }) {
      if (publication !== pub) return;
      room.off('trackUnpublished', back);
      showVideo('camera');
    });
  } catch (err) {
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
    await showVideo('camera');
  }
};
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
