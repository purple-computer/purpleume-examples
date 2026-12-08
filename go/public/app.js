import { Room, PurpleumeError } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

// Each tab is a different participant. A second join with the same identity
// would replace the first.
const identity = `user-${Math.random().toString(36).slice(2, 8)}`;

async function getToken() {
  const res = await fetch(`/token?identity=${identity}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

let room;

function reset() {
  $('videos').replaceChildren();
  $('join').disabled = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
}

$('join').onclick = async () => {
  $('join').disabled = true;
  show('Connecting...');
  try {
    // With getToken, the SDK can fetch a new token when it has to reconnect.
    room = await Room.connect(await getToken(), { getToken });
    $('leave').hidden = false;
    show(`Joined as ${identity}`);

    // Everyone else's camera and microphone arrive here.
    room.on('trackSubscribed', ({ track }) => $('videos').append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`Joined as ${identity}`));
    room.on('disconnected', ({ reason, error }) => {
      reset();
      // error.reason is the server's word for why it removed you or closed the room.
      show(error?.reason === 'spending_limit'
        ? 'The room was closed: the account reached its spending limit.'
        : `Left the room: ${reason}`);
    });
    // Some browsers do not play sound until the user clicks something.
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
