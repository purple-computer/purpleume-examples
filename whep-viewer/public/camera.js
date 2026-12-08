// Publishes this browser's camera and microphone into the room with the
// browser SDK, so that the viewer has something to play. Any publisher works
// the same: another SDK, or an encoder over WHIP.
import { Room, PurpleumeError } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

async function getToken() {
  const res = await fetch('/camera-token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

let room;

function reset() {
  $('stage').replaceChildren();
  $('start').disabled = false;
  $('stop').hidden = true;
}

$('start').onclick = async () => {
  $('start').disabled = true;
  show('Connecting...');
  try {
    room = await Room.connect(await getToken(), { getToken });
    room.on('disconnected', ({ reason, error }) => {
      reset();
      show(error?.reason === 'spending_limit'
        ? 'Stopped: the account reached its monthly spending limit'
        : `Stopped: ${reason}`);
    });
    const camera = await room.localParticipant.publishCamera();
    $('stage').append(camera.track.attach());
    await room.localParticipant.publishMicrophone();
    $('stop').hidden = false;
    show('Live');
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err));
  }
};

$('stop').onclick = () => room.disconnect();
