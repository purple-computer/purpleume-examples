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
      if (reason === 'kicked') notice(`${who} was removed by the host.`);
      else if (reason === 'banned') notice(`${who} was removed by the host and cannot come back for now.`);
      else notice(`${who} left.`);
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
    // forbidden: this identity was removed with ban.
    if (err instanceof PurpleumeError && err.code === 'forbidden') show('You cannot join this room for now.');
    else show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));
  }
};

$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
