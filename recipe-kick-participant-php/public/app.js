import { Room, PurpleumeError } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const notice = (text) => { const li = document.createElement('li'); li.textContent = text; $('notices').append(li); };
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
  // The server keeps a removed name out of this room for a while.
  if (body.error === 'removed') throw new Error(`The host removed you. You can join again at ${new Date(body.until).toLocaleTimeString()}.`);
  if (!res.ok) throw new Error(body.error);
  return body.token;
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
    room = await Room.connect(await getToken(), { getToken });
    $('leave').hidden = false;
    show(`In ${room.name} as ${room.localParticipant.name}`);

    room.on('trackSubscribed', ({ track }) => $('videos').append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    // Tell the others who was removed: the server says why each person left.
    room.on('participantLeft', ({ participant, reason }) => {
      const who = participant.name || participant.identity;
      notice(reason === 'kicked' ? `${who} was removed by the host.` : `${who} left.`);
    });
    room.on('disconnected', ({ reason }) => {
      reset();
      show(reason === 'kicked' ? 'The host removed you from the call.' : `Left the call: ${reason}`);
    });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    const camera = await room.localParticipant.publishCamera();
    $('videos').prepend(camera.track.attach());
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
