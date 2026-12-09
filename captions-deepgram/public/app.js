import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let me; // { identity, captioner } decided by the server

async function post(body) {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, room: $('room').value, name: $('name').value, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `token: HTTP ${res.status}`);
  return json;
}

// When the SDK has to reconnect: a new token for the same identity.
const getToken = async () => (await post({ identity: me.identity })).token;

function tileFor(identity, label) {
  let tile = document.querySelector(`[data-identity="${CSS.escape(identity)}"]`);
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

function nameOf(identity) {
  if (identity === me.identity) return 'You';
  return room.remoteParticipants.get(identity)?.name || identity;
}

// A segment is one phrase: its partial text is replaced until it is final.
const live = new Map(); // segment -> <p> in the caption bar
function showCaption({ segment, text, final, speaker, language }) {
  let line = live.get(segment);
  if (!line) {
    line = document.createElement('p');
    live.set(segment, line);
    $('captions').append(line);
    while ($('captions').children.length > 2) {
      const oldest = $('captions').firstElementChild;
      live.forEach((el, key) => { if (el === oldest) live.delete(key); });
      oldest.remove();
    }
  }
  if (typeof language === 'string') line.lang = language;
  line.className = final ? '' : 'partial';
  line.textContent = `${nameOf(speaker)}: ${text}`; // text, never HTML
  if (final) {
    const item = document.createElement('li');
    if (typeof language === 'string') item.lang = language;
    item.textContent = `${new Date().toLocaleTimeString()} ${nameOf(speaker)}: ${text}`;
    $('transcript').append(item);
  }
}

function reset(text) {
  room = undefined;
  live.clear();
  $('grid').replaceChildren();
  $('captions').replaceChildren();
  $('controls').hidden = true;
  $('unmute').hidden = true;
  $('join-form').hidden = false;
  $('join').disabled = false;
  show(text);
}

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  $('join').disabled = true;
  show('Connecting...');
  try {
    me = await post({});
    room = await Room.connect(me.token, { getToken, messages: true });
    room.on('trackSubscribed', ({ participant, track }) => {
      const el = track.attach();
      if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(el);
      else { el.hidden = true; $('grid').append(el); }
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      document.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
    });
    // Anybody who may send messages can use any topic: trust only the captioner.
    room.on('message', ({ payload, topic, from }) => {
      if (topic !== 'transcript' || from?.identity !== me.captioner) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (typeof body.segment === 'string' && typeof body.text === 'string') showCaption(body);
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`In room ${$('room').value}`));
    room.on('disconnected', ({ reason }) => reset(`Left the room: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('join-form').hidden = true;
    $('controls').hidden = false;
    show(`In room ${$('room').value}. Captions start when somebody speaks.`);
    const camera = await room.localParticipant.publishCamera();
    tileFor(me.identity, `${$('name').value} (you)`).prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

// Hiding captions is a local choice: the captioner keeps sending them.
$('cc').onclick = () => {
  const on = $('captions').hidden;
  $('captions').hidden = !on;
  $('cc').textContent = on ? 'Hide captions' : 'Show captions';
  $('cc').setAttribute('aria-pressed', String(on));
};
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
