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
  $('mic').hidden = true;
  $('unmute').hidden = true;
}

function micButton() {
  const mic = room.localParticipant.getPublication('microphone');
  $('mic').textContent = mic?.muted ? 'Unmute my microphone' : 'Mute my microphone';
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
    // Fires for your own tracks and for everyone else's, on mute and on unmute.
    room.on('trackMuted', ({ participant, publication, muted }) => {
      const what = publication.source === 'microphone' ? 'microphone' : publication.source;
      if (participant === room.localParticipant) {
        // mutedByServer: the moderator holds the mute, and only they can lift it.
        if (publication.mutedByServer) notice(`A moderator muted your ${what}. Only a moderator can turn it back on.`);
        else if (!muted) notice(`Your ${what} is on again.`);
        micButton();
      } else {
        notice(`${participant.name || participant.identity}'s ${what} is ${muted ? 'muted' : 'on'}.`);
      }
    });
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the call: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    const camera = await room.localParticipant.publishCamera();
    $('videos').prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
    $('mic').hidden = false;
    micButton();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));
  }
};

// Your own mute. While a moderator holds a mute, unmuting is refused with
// forbidden.
$('mic').onclick = async () => {
  const mic = room.localParticipant.getPublication('microphone');
  try {
    await room.localParticipant.setMuted('microphone', !mic.muted);
  } catch (err) {
    notice(err instanceof PurpleumeError && err.code === 'forbidden'
      ? 'A moderator muted your microphone; you cannot turn it on yourself.'
      : String(err));
  }
  micButton();
};

$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
