// The only client-side code of this example. htmx swaps the call fragment in
// (POST /join); this script finds it, joins the purpleUMe room, and leaves the
// room before htmx swaps the fragment out again.
import { Room, PurpleumeError } from '@purpleume/rtc';

let room = null; // the connected room, or null
let leaving = false; // the user pressed Leave: do not swap the lobby in twice

const $ = (id) => document.getElementById(id);
const show = (text) => { const el = $('status'); if (el) el.textContent = text; };

// When the SDK reconnects it asks for a new token. The server answers for the
// room in the session cookie only.
async function getToken() {
  const res = await fetch('/token', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `token: HTTP ${res.status}`);
  return body.token;
}

/** One tile per participant, holding their video and a name label. */
function tileFor(identity, label) {
  let tile = document.querySelector(`#grid [data-identity="${CSS.escape(identity)}"]`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.identity = identity;
    const name = document.createElement('span');
    name.textContent = label;
    tile.append(name);
    $('grid').append(tile);
  }
  return tile;
}

// purpleume:excerpt start
// htmx:load runs for every element htmx inserts, the roster included. Only
// the call fragment, still carrying its token, starts a call.
htmx.onLoad(async (el) => {
  if (!el.matches?.('#call[data-token]') || room) return;
  const token = el.dataset.token;
  el.removeAttribute('data-token'); // it has been read: keep it out of the page
  leaving = false;
  try {
    room = await Room.connect(token, { getToken });

    room.on('trackSubscribed', ({ participant, track }) => {
      const media = track.attach();
      if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(media);
      else { media.hidden = true; $('grid').append(media); }
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((m) => m.remove()));
    room.on('participantLeft', ({ participant }) => {
      document.querySelector(`#grid [data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`In room ${el.dataset.room}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });
    // Removed, the room closed, or the connection gave up: back to the lobby.
    room.on('disconnected', ({ reason }) => endCall(`Left the room: ${reason}`));

    show(`In room ${el.dataset.room}`);
    const camera = await room.localParticipant.publishCamera();
    tileFor(room.localParticipant.identity, `${el.dataset.name} (you)`).prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    endCall(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
});
// purpleume:excerpt end

// The call ended without the Leave button: ask the server for the lobby
// fragment, the same one Leave gets, and say why.
function endCall(why) {
  room = null;
  if (leaving || !$('call')) return;
  leaving = true;
  htmx.ajax('POST', '/leave', { target: '#stage' }).then(() => {
    const note = $('lobby-note');
    if (note) note.textContent = why;
  });
}

// Leave (hx-post="/leave"), or any other swap of #stage: leave the room first,
// so that a swapped-out fragment does not leave a call running.
document.body.addEventListener('htmx:beforeSwap', (event) => {
  if (event.detail.target?.id !== 'stage' || !room) return;
  leaving = true;
  const ending = room;
  room = null;
  void ending.disconnect();
});
window.addEventListener('pagehide', () => { void room?.disconnect(); });

// The buttons of the call fragment. Mute keeps the track published and sends nothing.
document.body.addEventListener('click', async (event) => {
  if (!room) return;
  const id = event.target.id;
  if (id === 'mute' || id === 'camera') {
    const source = id === 'mute' ? 'microphone' : 'camera';
    const off = !room.localParticipant.getPublication(source)?.muted;
    await room.localParticipant.setMuted(source, off).catch((err) => show(String(err.message ?? err)));
    event.target.textContent = id === 'mute' ? (off ? 'Unmute' : 'Mute') : (off ? 'Camera on' : 'Camera off');
  }
  if (id === 'unmute') {
    await room.resumePlayback();
    $('unmute').hidden = room.playbackBlockedElements.length === 0;
  }
});
