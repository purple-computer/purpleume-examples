import { Room, PurpleumeError } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
$('join').room.value = new URLSearchParams(location.search).get('room') || 'demo';

let room;
let form;

async function getToken() {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(form),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

// A notice from the server: { text, private }. Shown as text, never as HTML.
function addNotice({ text, private: onlyYou }, sentAt) {
  const li = document.createElement('li');
  const time = new Date(sentAt).toLocaleTimeString();
  li.textContent = `${time} ${onlyYou ? 'Only to you' : 'To everyone'}: ${text}`;
  if (onlyYou) li.className = 'private';
  $('notices').prepend(li);
}

function reset() {
  $('videos').replaceChildren();
  $('join').hidden = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
}

$('join').onsubmit = async (e) => {
  e.preventDefault();
  form = Object.fromEntries(new FormData(e.target));
  $('join').hidden = true;
  show('Connecting...');
  try {
    // messages: true, or nothing is received.
    room = await Room.connect(await getToken(), { getToken, messages: true });
    $('leave').hidden = false;
    show(`In ${room.name} as ${room.localParticipant.name}`);

    room.on('message', ({ payload, topic, from, sentAt }) => {
      // Only your server sends without `from`; a participant could send any topic.
      if (topic !== 'notice' || from) return;
      try {
        addNotice(JSON.parse(payload), sentAt);
      } catch {
        // not the JSON this page expects
      }
    });
    room.on('trackSubscribed', ({ track }) => $('videos').append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the call: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    const camera = await room.localParticipant.publishCamera();
    $('videos').prepend(camera.track.attach());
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
