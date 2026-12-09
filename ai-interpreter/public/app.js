import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { session, identity, agent } of this person, decided by the server
const names = new Map(); // identity -> name, from the others' tokens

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

// Without a code the server opens a session and sends an interpreter to it.
async function join() {
  session = await post({
    name: $('name').value,
    language: $('language').value,
    session: $('session').value.trim(),
    voice: $('voice').checked,
  });
  return session.token;
}

// When the SDK has to reconnect: a new token for the same person.
async function getToken() {
  return (await post({ session: session.session, identity: session.identity })).token;
}

// Each caption arrives in this person's language only: the interpreter sends
// it to the people who read that language.
function showCaption({ text, speaker, language }) {
  const line = document.createElement('li');
  const mine = speaker === session.identity;
  line.className = mine ? 'you' : 'other';
  if (typeof language === 'string') line.lang = language; // the right font for each script
  line.textContent = `${mine ? 'You' : names.get(speaker) ?? speaker}: ${text}`; // text, never HTML
  $('captions').append(line);
}

function interpreterAudio() {
  return [...document.querySelectorAll('audio[data-interpreter]')];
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
  show('Joining...');
  try {
    room = await Room.connect(await join(), { getToken, messages: true });
    $('leave').hidden = false;
    $('code').textContent = session.session;
    show('Connected. Speak your language.');
    for (const p of room.remoteParticipants.values()) names.set(p.identity, p.name ?? p.identity);
    room.on('participantJoined', ({ participant }) => names.set(participant.identity, participant.name ?? participant.identity));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === session.agent) $('agent').textContent = 'not in the room';
    });

    // The others' voices and the interpreter's voice (when it speaks).
    room.on('trackSubscribed', ({ track, participant }) => {
      const el = track.attach();
      if (participant.identity === session.agent) {
        el.dataset.interpreter = '';
        el.muted = !$('hear').checked;
      }
      document.body.append(el);
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));

    // People cannot send messages, and the page trusts only the interpreter.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== session.agent) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') $('agent').textContent = body.state;
      if (topic === 'transcript' && typeof body.text === 'string') showCaption(body);
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected. Speak your language.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the session: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('hear').onchange = () => interpreterAudio().forEach((el) => { el.muted = !$('hear').checked; });
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
