import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let lesson; // { room, identity, tutor } of this lesson, decided by the server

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

// When the SDK has to reconnect: a new token for the same lesson.
async function getToken() {
  return (await post({ room: lesson.room, identity: lesson.identity })).token;
}

function line(list, className, text) {
  const li = document.createElement('li');
  li.className = className;
  li.textContent = text; // text, never HTML
  $(list).append(li);
  li.scrollIntoView({ block: 'nearest' });
  return li;
}

// A word with its reading over it: <ruby>勉強<rt>べんきょう</rt></ruby>, built from text nodes.
function ruby(word, reading) {
  const r = document.createElement('ruby');
  r.append(word);
  const rt = document.createElement('rt');
  rt.textContent = reading;
  r.append(rt);
  return r;
}

const known = new Set();
function showCorrection({ heard, corrected, reason, words }) {
  const li = line('corrections', '', '');
  const was = document.createElement('div');
  was.className = 'heard';
  was.textContent = heard;
  const now = document.createElement('div');
  now.className = 'corrected';
  now.lang = 'ja';
  now.textContent = corrected;
  const why = document.createElement('div');
  why.textContent = reason ?? '';
  li.append(was, now, why);
  for (const { word, reading } of Array.isArray(words) ? words : []) {
    if (typeof word !== 'string' || typeof reading !== 'string' || known.has(word)) continue;
    known.add(word);
    const w = document.createElement('li');
    w.append(ruby(word, reading));
    $('words').append(w);
  }
}

// repeat and slow go to the tutor only.
async function control(action) {
  await room.sendMessage(JSON.stringify({ action }), { topic: 'tutor.control', to: [lesson.tutor] });
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('join').disabled = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
  $('repeat').disabled = true;
  $('slow').disabled = true;
  $('tutor').textContent = 'not in the room';
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Starting...');
  try {
    // The server picks a new room for the lesson and starts a tutor there.
    lesson = await post({ level: $('level').value, explain: $('explain').value });
    room = await Room.connect(lesson.token, { getToken, messages: true });
    $('leave').hidden = false;
    $('repeat').disabled = false;
    $('slow').disabled = false;
    show('Connected. The tutor greets you in a moment; answer in Japanese.');

    // The tutor's voice arrives like any participant's microphone.
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === lesson.tutor) $('tutor').textContent = 'not in the room';
    });

    // Anybody who may send messages can use any topic: trust only the tutor.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== lesson.tutor) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') $('tutor').textContent = body.state;
      if (topic === 'transcript' && typeof body.text === 'string') {
        const mine = body.speaker === lesson.identity;
        line('transcript', mine ? 'you' : 'tutor', `${mine ? 'You' : '先生'}: ${body.text}`);
      }
      if (topic === 'corrections' && typeof body.corrected === 'string') showCorrection(body);
      if (topic === 'tutor.speed') show(`The tutor speaks slower now (${body.speed}).`);
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`The lesson has ended: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('repeat').onclick = () => control('repeat').catch((err) => show(`Not sent: ${err.code ?? err.message}`));
$('slow').onclick = () => control('slow').catch((err) => show(`Not sent: ${err.code ?? err.message}`));
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
