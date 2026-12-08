import { Room, PurpleumeError } from './rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

// Reads what the token says, without checking the signature: the server does that.
function readClaims(token) {
  const part = token.split('.')[1] ?? '';
  const bytes = Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

let room;

function reset() {
  $('videos').replaceChildren();
  $('join').disabled = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
}

$('join').onclick = async () => {
  const token = $('token').value.trim();
  let claims;
  try {
    claims = readClaims(token);
    const { sub, room: name, region, exp, grants } = claims;
    $('claims').textContent = JSON.stringify(
      { identity: sub, room: name, region, expires: new Date(exp * 1000).toISOString(), grants: grants ?? 'everything allowed' },
      null,
      2,
    );
  } catch {
    show('That is not a connection token');
    return;
  }
  $('join').disabled = true;
  show('Connecting...');
  try {
    room = await Room.connect(token);
    $('leave').hidden = false;
    show(`Joined ${room.name} as ${room.localParticipant.identity}`);

    room.on('trackSubscribed', ({ track }) => $('videos').append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('disconnected', ({ reason }) => {
      reset();
      show(`Left the room: ${reason}`);
    });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    // A viewer token (publish: false) has nothing to publish.
    if (claims.grants?.publish !== false) {
      try {
        const camera = await room.localParticipant.publishCamera();
        $('videos').prepend(camera.track.attach());
        await room.localParticipant.publishMicrophone();
      } catch (err) {
        // forbidden: the token's grants do not allow this source.
        show(err instanceof PurpleumeError ? `Joined, but could not publish: ${err.code}` : String(err));
      }
    }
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
