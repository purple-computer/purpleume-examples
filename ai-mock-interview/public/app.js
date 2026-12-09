import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { room, identity, interviewer } of this interview, decided by the server
let endsAt = 0; // the page's own clock, reset by every question card
let timer;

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

// When the SDK has to reconnect: a new token for the same interview.
async function getToken() {
  return (await post({ room: session.room, identity: session.identity })).token;
}

function tick() {
  const left = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
  $('timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
}

function caption({ text, speaker }) {
  const li = document.createElement('li');
  li.textContent = `${speaker === session.identity ? 'You' : 'Interviewer'}: ${text}`; // text, never HTML
  $('transcript').append(li);
}

function reset() {
  clearInterval(timer);
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('call').hidden = true;
  $('setup').hidden = false;
  $('join').disabled = false;
}

$('setup').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Preparing the interview...');
  try {
    // The server picks a room and starts an interviewer, which writes the plan first.
    session = await post({
      role: $('role').value, kind: $('kind').value, minutes: Number($('minutes').value), description: $('description').value,
    });
    room = await Room.connect(session.token, { getToken, messages: true });
    $('setup').hidden = true;
    $('call').hidden = false;
    $('review').hidden = true;
    endsAt = Date.now() + session.minutes * 60000;
    timer = setInterval(tick, 1000);
    show('Connected. The interviewer starts in a moment.');

    room.on('trackSubscribed', ({ track }) => {
      if (track.kind === 'audio') document.body.append(track.attach());
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));

    // Anybody who may send messages can use any topic: trust only the interviewer.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== session.interviewer) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'interview.question' && typeof body.text === 'string') {
        $('progress').textContent = `Question ${body.n} of ${body.total}${body.followUp ? ' (follow-up)' : ''}`;
        $('question').textContent = body.text;
        endsAt = Date.now() + body.remaining * 1000;
      }
      if (topic === 'transcript' && typeof body.text === 'string') caption(body);
      if (topic === 'agent.state' && body.state === 'listening') show('Your turn. Press I\'m done when you have finished.');
      if (topic === 'agent.state' && body.state === 'speaking') show('The interviewer is speaking.');
      if (topic === 'interview.review' && typeof body.text === 'string') {
        $('review-text').textContent = body.text;
        $('review').hidden = false;
      }
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`The interview has ended: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    const camera = await room.localParticipant.publishCamera();
    $('self').replaceChildren(camera.track.attach()); // your own video, muted
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

// "I'm done" goes to the interviewer only.
$('done').onclick = () => room.sendMessage('{}', { topic: 'interview.done', to: [session.interviewer] })
  .catch((err) => show(`Not sent: ${err.code ?? err.message}`));
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
