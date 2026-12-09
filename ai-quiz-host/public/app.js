import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const LETTERS = 'ABCD';

let room;
let me; // { identity, key, role, host } from the server
let card; // the question on screen
let deadline = 0;
let countdown;

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// When the SDK has to reconnect: a new token for the same identity.
async function getToken() {
  return (await post('/api/token', { role: me.role, name: $('name').value, identity: me.identity, key: me.key })).token;
}

function tile(participant, track) {
  let fig = document.getElementById(`tile-${participant.identity}`);
  if (!fig) {
    fig = document.createElement('figure');
    fig.id = `tile-${participant.identity}`;
    const name = document.createElement('figcaption');
    name.textContent = participant.name || participant.identity; // text, never HTML
    fig.append(name);
    $('tiles').append(fig);
  }
  fig.prepend(track.attach());
}

function showCard(body) {
  card = body;
  $('card').hidden = false;
  $('progress').textContent = `Question ${body.n} of ${body.total}`;
  $('question').textContent = body.text;
  $('choices').replaceChildren(...body.choices.map((choice, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${LETTERS[i]}: ${choice}`;
    b.disabled = true; // until the host opens answering
    b.onclick = () => answer(i, b);
    return b;
  }));
  $('countdown').textContent = '';
}

function open({ id, seconds }) {
  if (card?.id !== id) return;
  deadline = Date.now() + seconds * 1000;
  if (me.role === 'contestant' && !$('choices').querySelector('.picked')) {
    $('choices').querySelectorAll('button').forEach((b) => { b.disabled = false; });
  }
  clearInterval(countdown);
  countdown = setInterval(() => {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    $('countdown').textContent = `${left} s`; // the host decides what is late, not this clock
    if (!left) clearInterval(countdown);
  }, 200);
}

function close({ id, answer }) {
  if (card?.id !== id) return;
  clearInterval(countdown);
  $('countdown').textContent = 'Time is up';
  $('choices').querySelectorAll('button').forEach((b, i) => {
    b.disabled = true;
    if (i === answer) b.classList.add('right');
  });
}

// One answer per question, to the host only.
async function answer(choice, button) {
  $('choices').querySelectorAll('button').forEach((b) => { b.disabled = true; });
  button.classList.add('picked');
  try {
    await room.sendMessage(JSON.stringify({ id: card.id, choice }), { topic: 'quiz.answer', to: [me.host] });
  } catch (err) {
    show(`Your answer was not sent: ${err.code ?? err.message}`);
  }
}

function scores(rows) {
  $('scores').replaceChildren(...rows.map(({ name, score }) => {
    const li = document.createElement('li');
    li.textContent = `${name}: ${score}`;
    return li;
  }));
}

function control(action) {
  return room.sendMessage(JSON.stringify({ action }), { topic: 'quiz.control', to: [me.host] })
    .catch((err) => show(`Not sent: ${err.code ?? err.message}`));
}

function reset() {
  document.querySelectorAll('audio, #tiles figure').forEach((el) => el.remove());
  clearInterval(countdown);
  $('join').disabled = false;
  $('join-form').hidden = false;
  $('leave').hidden = true;
  $('producer').hidden = true;
}

$('join-form').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Joining...');
  try {
    me = await post('/api/token', { role: $('role').value, name: $('name').value });
    room = await Room.connect(me.token, { getToken, messages: true });
    $('join-form').hidden = true;
    $('leave').hidden = false;
    $('producer').hidden = me.role !== 'producer';
    show(me.role === 'producer' ? 'Connected. Start the show when the contestants are in.' : 'Connected. Waiting for the host.');

    room.on('trackSubscribed', ({ track, participant }) => {
      if (track.kind === 'audio') document.body.append(track.attach());
      else tile(participant, track);
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => document.getElementById(`tile-${participant.identity}`)?.remove());

    // Anybody who may send messages can use any topic: trust only the host.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== me.host) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'quiz.question' && Array.isArray(body.choices)) showCard(body);
      if (topic === 'quiz.open') open(body);
      if (topic === 'quiz.close') close(body);
      if (topic === 'quiz.scores' && Array.isArray(body.scores)) scores(body.scores);
      if (topic === 'quiz.end') show(body.winner ? `The winner is ${body.winner}!` : 'The show is over.');
      if (topic === 'transcript' && typeof body.text === 'string') $('caption').textContent = body.text;
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('Connected.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the show: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    if (me.role === 'contestant') {
      const camera = await room.localParticipant.publishCamera();
      tile({ identity: me.identity, name: `${$('name').value} (you)` }, camera.track);
      await room.localParticipant.publishMicrophone();
    }
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('start').onclick = async () => {
  try {
    const { started } = await post('/api/start', {});
    show(started ? 'The host is joining.' : 'The host is already on.');
  } catch (err) {
    show(err.message);
  }
};
for (const action of ['pause', 'resume', 'skip', 'time']) $(action).onclick = () => control(action);
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
