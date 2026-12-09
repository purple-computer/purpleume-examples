// The room page: asks this server for a token and joins with the browser SDK.
import { PurpleumeError, Room } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const csrfToken = document.querySelector('meta[name="csrf-token"]').content;
let room;

const note = (text) => ($('note').textContent = text);
const describe = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err)));

// Called to join, and again by the SDK when a reconnect needs a fresh token.
// The session cookie says who you are; the x-csrf-token header passes
// Phoenix's protect_from_forgery.
async function fetchToken(name) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(name)}/token`, {
    method: 'POST',
    headers: { 'x-csrf-token': csrfToken, accept: 'application/json' },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  note('');
  const name = $('room').value.trim();
  $('join').disabled = true;
  try {
    room = await Room.connect(await fetchToken(name), { getToken: () => fetchToken(name) });
    room.on('trackSubscribed', ({ track, participant }) => {
      const el = track.attach();
      el.dataset.identity = participant.identity;
      (track.kind === 'video' ? $('videos') : $('audio')).append(el);
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('playbackBlocked', () => note('Click anywhere to turn on the sound.'));
    room.on('disconnected', ({ reason, error }) => {
      $('videos').replaceChildren();
      $('audio').replaceChildren();
      $('join').disabled = false;
      $('leave').hidden = true;
      note(reason === 'client_initiated' ? 'You left the room.' : error ? describe(error) : `Disconnected: ${reason}.`);
    });
    $('leave').hidden = false;
    await room.localParticipant.publishCamera();
    await room.localParticipant.publishMicrophone();
    const mine = room.localParticipant.getPublication('camera')?.track?.attach();
    if (mine) {
      mine.classList.add('mine');
      $('videos').prepend(mine);
    }
  } catch (err) {
    note(describe(err));
    $('join').disabled = false;
  }
};

$('leave').onclick = () => room?.disconnect();
document.addEventListener('click', () => room?.resumePlayback().catch(() => {}));
