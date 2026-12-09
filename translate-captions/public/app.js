import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let room;
let me; // { identity, captioner, languages } decided by the server

// Start with the browser's language when it is offered.
const browserLanguage = navigator.language.slice(0, 2);
if ([...$('language').options].some((o) => o.value === browserLanguage)) $('language').value = browserLanguage;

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

// Tell the captioner which language this viewer reads. Only the captioner
// receives it (to), and it translates only into languages somebody reads.
async function sendLanguage() {
  if (!room || !room.remoteParticipants.has(me.captioner)) return; // sent again when it joins
  const payload = JSON.stringify({ language: $('language').value });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await room.sendMessage(payload, { topic: 'caption.language', to: [me.captioner] });
      return;
    } catch (err) {
      // Right after joining, the message connection may still be opening.
      if (!(err instanceof PurpleumeError) || err.code !== 'not_connected') throw err;
      await sleep(1000);
    }
  }
}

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

// One line per segment: the words as said, then the translation when it comes.
const lines = new Map(); // segment -> { bar: <p>, item: <li> }
function lineFor(segment, speaker) {
  let line = lines.get(segment);
  if (!line) {
    const bar = document.createElement('p');
    const item = document.createElement('li');
    line = { bar, item, speaker };
    lines.set(segment, line);
    $('captions').append(bar);
    $('transcript').append(item);
    while ($('captions').children.length > 2) $('captions').firstElementChild.remove();
  }
  return line;
}

function render(line) {
  for (const el of [line.bar, line.item]) {
    el.replaceChildren(); // text only, never HTML
    const main = document.createElement('span');
    const shown = line.translation ?? line.original;
    main.lang = shown.language ?? '';
    main.textContent = `${nameOf(line.speaker)}: ${shown.text}`;
    el.append(main);
    if (line.translation && line.original) {
      const original = document.createElement('small');
      original.className = 'original';
      original.lang = line.original.language ?? '';
      original.textContent = line.original.text;
      el.append(' ', original);
    }
  }
}

function reset(text) {
  room = undefined;
  lines.clear();
  $('grid').replaceChildren();
  $('captions').replaceChildren();
  $('in-call').hidden = true;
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
    for (const option of [...$('language').options]) option.hidden = !me.languages.includes(option.value);
    room = await Room.connect(me.token, { getToken, messages: true });
    room.on('trackSubscribed', ({ participant, track }) => {
      const el = track.attach();
      if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(el);
      else { el.hidden = true; $('grid').append(el); }
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantJoined', ({ participant }) => {
      if (participant.identity === me.captioner) sendLanguage().catch((err) => show(String(err.message ?? err)));
    });
    room.on('participantLeft', ({ participant }) => {
      document.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
    });
    // Anybody who may send messages can use any topic: trust only the captioner.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== me.captioner) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      // The captioner asks when it starts to listen to messages: what was sent before is lost.
      if (topic === 'caption.language' && body.ask === 'language') {
        sendLanguage().catch((err) => show(String(err.message ?? err)));
        return;
      }
      if (typeof body.segment !== 'string' || typeof body.text !== 'string') return;
      const line = lineFor(body.segment, body.speaker);
      if (topic === 'transcript') line.original = body;
      else if (topic === 'caption.translation') line.translation = body;
      else return;
      render(line);
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`In room ${$('room').value}`));
    room.on('disconnected', ({ reason }) => reset(`Left the room: ${reason}`));
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    $('join-form').hidden = true;
    $('in-call').hidden = false;
    show(`In room ${$('room').value}. Captions start when somebody speaks.`);
    await sendLanguage();
    const camera = await room.localParticipant.publishCamera();
    tileFor(me.identity, `${$('name').value} (you)`).prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

// A new choice goes to the captioner at once; the next line comes in that language.
$('language').onchange = () => sendLanguage().catch((err) => show(String(err.message ?? err)));
$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
