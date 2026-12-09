// The player: joins the station's room with an audio-only listener token and
// plays the studio's track. The browser SDK comes from /rtc.js.
import { PurpleumeError, Room } from '/rtc.js';

const ENCODER = 'studio-encoder';
const PANEL = 'studio-panel';
const $ = (id) => document.getElementById(id);
const note = (text) => void ($('note').textContent = text);
const message = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));
let room = null;

async function listenToken() {
  const res = await fetch('/api/listen', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body;
}

function showState() {
  if (!room) return void ($('state').textContent = 'Not listening');
  if (room.state === 'reconnecting') return void ($('state').textContent = 'Connection lost, reconnecting...');
  const studio = [...room.remoteParticipants.values()].find((p) => p.identity === ENCODER);
  $('state').textContent = studio?.getPublication('microphone')?.track ? 'On air' : 'Off air: the station is not broadcasting right now';
}

$('play').onclick = async () => {
  $('play').disabled = true;
  note('');
  try {
    const { token, nowPlaying } = await listenToken();
    if (nowPlaying) $('now-playing').textContent = nowPlaying;
    // getToken: a reconnect gets a new token with the same identity (cookie).
    room = await Room.connect(token, { getToken: async () => (await listenToken()).token, messages: true });
  } catch (err) {
    $('play').disabled = false;
    return note(`Could not join: ${message(err)}`);
  }
  room.on('trackSubscribed', ({ participant, track }) => {
    if (participant.identity !== ENCODER || track.kind !== 'audio') return;
    const el = track.attach();
    el.volume = Number($('volume').value);
    $('audio').replaceChildren(el);
    showState();
  });
  for (const e of ['participantJoined', 'participantLeft', 'trackUnsubscribed', 'reconnecting', 'reconnected']) room.on(e, showState);
  room.on('playbackBlocked', () => void ($('sound').hidden = false));
  // The title comes from the server only: a message without a sender.
  room.on('message', ({ topic, payload, from }) => {
    if (topic !== 'nowplaying' || from) return;
    try {
      $('now-playing').textContent = JSON.parse(payload).title || '-';
    } catch {}
  });
  room.on('disconnected', ({ reason }) => {
    room = null;
    $('audio').replaceChildren();
    $('play').disabled = false;
    $('play').hidden = false;
    $('stop').hidden = true;
    $('request').hidden = true;
    $('sound').hidden = true;
    if (reason !== 'client_initiated') note(`Disconnected (${reason}).`);
    showState();
  });
  $('play').hidden = true;
  $('stop').hidden = false;
  $('request').hidden = false;
  showState();
};

$('stop').onclick = () => room?.disconnect();
$('sound').onclick = async () => {
  await room?.resumePlayback();
  $('sound').hidden = true;
};
$('volume').oninput = () => {
  for (const el of $('audio').querySelectorAll('audio')) el.volume = Number($('volume').value);
};

$('request').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('request-text').value.trim().slice(0, 200);
  if (!room || !text) return;
  try {
    await sendRequest(text);
    $('request-text').value = '';
    note('Request sent.');
  } catch (err) {
    note(err instanceof PurpleumeError && err.code === 'not_found' ? 'The studio is not reading requests right now.' : `The request was not sent: ${message(err)}`);
  }
};

/** Right after joining, the message channel can still be opening: try again on not_connected. */
async function sendRequest(text) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await room.sendMessage(text, { topic: 'requests', to: PANEL });
    } catch (err) {
      if (!(err instanceof PurpleumeError) || err.code !== 'not_connected' || attempt === 4) throw err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

const station = await fetch('/api/station').then((r) => r.json()).catch(() => ({}));
if (station.error) note(station.error);
if (station.name) {
  $('station').textContent = station.name;
  document.title = station.name;
}
if (station.nowPlaying) $('now-playing').textContent = station.nowPlaying;
