import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, agent, questions } of the interview, decided by the server

async function post(body) {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, name: $('name').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// The server picks a new room and starts an interviewer there.
async function startInterview() {
  session = await post({});
  return session.token;
}

// When the SDK has to reconnect: a new token for the same interview.
async function getToken() {
  return (await post({ room: session.room, identity: session.identity })).token;
}

const lines = new Map(); // segment -> <li>, so a growing question replaces its line
function showTranscript({ text, segment, speaker }) {
  let line = lines.get(segment);
  if (!line) {
    line = document.createElement('li');
    lines.set(segment, line);
    $('transcript').append(line);
  }
  const mine = speaker === session.identity;
  line.className = mine ? 'you' : 'agent';
  line.textContent = `${mine ? 'You' : 'Interviewer'}: ${text}`; // text, never HTML
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('join').disabled = false;
  $('leave').hidden = true;
  $('done').hidden = true;
  $('unmute').hidden = true;
  $('agent').textContent = 'not in the room';
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Starting...');
  try {
    room = await Room.connect(await startInterview(), { getToken, messages: true });
    $('leave').hidden = false;
    show('Connected. The interviewer will greet you.');

    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === session.agent) $('agent').textContent = 'not in the room';
    });

    // Anybody who may send messages can use any topic: trust only the interviewer.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== session.agent) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') {
        $('agent').textContent = body.state;
        $('done').hidden = body.state !== 'listening' || $('progress').textContent === '-';
      }
      if (topic === 'transcript' && typeof body.text === 'string') showTranscript(body);
      if (topic === 'interview.progress') $('progress').textContent = `${body.question} of ${body.of}`;
      if (topic === 'interview.done') { $('done').hidden = true; show('Thank you. Your answers have been passed to the recruiter.'); }
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the interview: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

// "I have finished": the one message the candidate sends, to the interviewer only.
$('done').onclick = async () => {
  const send = () => room.sendMessage(JSON.stringify({ done: true }), { topic: 'interview.next', to: [session.agent] });
  try {
    // Messages can be not_connected for a moment after joining or reconnecting: try once more.
    await send().catch(async (err) => {
      if (err?.code !== 'not_connected') throw err;
      await new Promise((r) => setTimeout(r, 1000));
      await send();
    });
    $('done').hidden = true;
  } catch (err) {
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
