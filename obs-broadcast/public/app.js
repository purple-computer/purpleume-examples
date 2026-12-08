import { Room, PurpleumeError } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

const viewer = Math.random().toString(36).slice(2, 10);

async function getToken() {
  const res = await fetch(`/token?viewer=${viewer}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

let room;

// OBS is a participant like any other, with the identity from its token.
function update() {
  const others = [...room.remoteParticipants.values()];
  show(others.some((p) => p.identity === 'studio') ? 'Live' : 'Waiting for the broadcast');
  const viewers = 1 + others.filter((p) => p.identity.startsWith('viewer-')).length;
  $('viewers').textContent = `${viewers} watching`;
}

function reset() {
  $('stage').replaceChildren();
  $('viewers').textContent = '';
  $('watch').hidden = false;
  $('watch').disabled = false;
  $('stop').hidden = true;
  $('unmute').hidden = true;
}

$('watch').onclick = async () => {
  $('watch').disabled = true;
  show('Connecting...');
  try {
    room = await Room.connect(await getToken(), { getToken });
    $('watch').hidden = true;
    $('stop').hidden = false;
    update();

    room.on('participantJoined', update);
    room.on('participantLeft', update);
    room.on('trackSubscribed', ({ track }) => $('stage').append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));

    // A viewer whose connection cannot carry the smallest quality OBS sends
    // keeps the sound, and the video comes back when there is room for it.
    room.on('trackPaused', () => show('Video paused: slow connection'));
    room.on('trackResumed', update);

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', update);
    room.on('disconnected', ({ reason, error }) => {
      reset();
      show(error?.reason === 'spending_limit'
        ? 'Stopped: the account reached its monthly spending limit'
        : `Stopped: ${reason}`);
    });
    // Some browsers do not play sound until the user clicks something.
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });
  } catch (err) {
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));
  }
};

$('stop').onclick = () => room.disconnect();

$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
