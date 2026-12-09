import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

// A link to a running meeting carries its room in the fragment: #room=meeting-...
const linked = new URLSearchParams(location.hash.slice(1)).get('room');
let room;
let session; // { room, identity, notetaker }, decided by the server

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

// The first token starts a meeting, or joins the linked one. When the SDK has
// to reconnect, it asks again for the same meeting and identity.
async function firstToken() {
  session = await post(linked ? { room: linked } : {});
  return session.token;
}
const getToken = async () => (await post({ room: session.room, identity: session.identity })).token;

function addLine(list, text, key) {
  let item = key && document.querySelector(`#${list} [data-key="${CSS.escape(key)}"]`);
  if (!item) {
    item = document.createElement('li');
    if (key) item.dataset.key = key;
    $(list).append(item);
  }
  item.textContent = text; // text, never HTML
}

function listPeople() {
  $('people').replaceChildren();
  addLine('people', `${$('name').value} (you)`);
  for (const p of room.remoteParticipants.values()) addLine('people', p.name || p.identity, p.identity);
}

// Captions come from the note-taker only; nobody else may send messages.
function onMessage({ payload, topic, from }) {
  if (topic !== 'transcript' || from?.identity !== session.notetaker) return;
  let body;
  try { body = JSON.parse(payload); } catch { return; }
  if (typeof body.text !== 'string') return;
  const speaker = body.speaker === session.identity ? 'You' : room.remoteParticipants.get(body.speaker)?.name || body.speaker;
  addLine('notes', `${speaker}: ${body.text}`);
}

function reset(text) {
  room = undefined;
  $('controls').hidden = true;
  $('link-box').hidden = true;
  $('join-form').hidden = false;
  $('people').replaceChildren();
  show(text);
}

async function join() {
  show('Connecting...');
  try {
    room = await Room.connect(await firstToken(), { getToken, messages: true });
    room.on('trackSubscribed', ({ track }) => {
      const el = track.attach();
      el.hidden = true;
      document.body.append(el);
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantJoined', listPeople);
    room.on('participantLeft', listPeople);
    room.on('message', onMessage);
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('In the meeting'));
    room.on('disconnected', ({ reason }) => reset(`Left the meeting: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('join-form').hidden = true;
    $('controls').hidden = false;
    $('link').value = `${location.origin}/#room=${encodeURIComponent(session.room)}`;
    $('link-box').hidden = false;
    $('notetaker-state').textContent = '(the note-taker writes them down)';
    listPeople();
    show('In the meeting');
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
}

if (linked) $('join').textContent = 'Join the meeting';
$('join-form').onsubmit = (e) => { e.preventDefault(); join(); };
$('leave').onclick = () => room?.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
