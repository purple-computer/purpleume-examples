import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let ticket;
let match; // { room, identity, partner, icebreaker }
let card; // the prompt on screen: { id, text }
let muted = false;

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

// The ticket is the seat: polling with it returns the room and a fresh token,
// also when the SDK reconnects.
async function getToken() {
  const r = await post('/api/poll', { ticket });
  if (r.status !== 'matched') throw new Error('not matched');
  return r.token;
}

function tileFor(participant, label) {
  let tile = document.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.identity = participant.identity;
    const name = document.createElement('span');
    name.textContent = label;
    tile.append(name);
    $('grid').append(tile);
  }
  return tile;
}

function showCard(body) {
  card = body;
  $('card-text').textContent = body.text; // as text, never as HTML
  $('card').hidden = false;
  // Restart the slide-in.
  $('card').style.animation = 'none';
  void $('card').offsetWidth;
  $('card').style.animation = '';
}

function reset(text) {
  room = undefined;
  ticket = undefined;
  card = undefined;
  $('grid').replaceChildren();
  $('card').hidden = true;
  $('controls').hidden = true;
  $('match-form').hidden = false;
  $('match').disabled = false;
  show(text);
}

async function waitForPartner() {
  for (;;) {
    const r = await post('/api/poll', { ticket });
    if (r.status === 'matched') return r;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

$('match-form').onsubmit = async (event) => {
  event.preventDefault();
  $('match').disabled = true;
  try {
    const interests = [...document.querySelectorAll('input[name=interest]:checked')].map((i) => i.value);
    ticket = (await post('/api/match', { name: $('name').value, interests })).ticket;
    show('Waiting for someone to talk to...');
    match = await waitForPartner();
    show(`Connecting to ${match.partner}...`);

    room = await Room.connect(match.token, { getToken, messages: true });

    // The icebreaker is a participant without tracks: keep it out of the grid.
    room.on('trackSubscribed', ({ participant, track }) => {
      if (participant.identity === match.icebreaker) return;
      const el = track.attach();
      if (track.kind === 'video') tileFor(participant, participant.name ?? participant.identity).prepend(el);
      else { el.hidden = true; $('grid').append(el); }
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === match.icebreaker) return;
      document.querySelector(`[data-identity="${CSS.escape(participant.identity)}"]`)?.remove();
      show(`${participant.name ?? 'Your partner'} left. Leave and find someone new.`);
    });

    // Prompt cards: topic "icebreaker", from the icebreaker's identity only.
    // Anyone with the message grant could send that topic.
    room.on('message', ({ payload, topic, from }) => {
      if (topic !== 'icebreaker' || from?.identity !== match.icebreaker) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (typeof body?.text === 'string' && typeof body?.id === 'string') showCard(body);
    });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`Talking with ${match.partner}`));
    room.on('disconnected', ({ reason }) => reset(`Left the chat (${reason}).`));

    $('match-form').hidden = true;
    $('controls').hidden = false;
    show(`Talking with ${match.partner}`);
    const camera = await room.localParticipant.publishCamera();
    tileFor(room.localParticipant, `${$('name').value} (you)`).prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

// Next and the thumbs go to the icebreaker only.
const toIcebreaker = (topic, body) => room?.sendMessage(JSON.stringify(body), { topic, to: [match.icebreaker] })
  .catch((err) => show(`Not sent: ${err.code ?? err.message}`));
$('next').onclick = () => toIcebreaker('icebreaker.next', {});
$('up').onclick = () => { if (card) toIcebreaker('icebreaker.vote', { text: card.text, up: true }); $('card').hidden = true; };
$('down').onclick = () => { if (card) toIcebreaker('icebreaker.vote', { text: card.text, up: false }); $('card').hidden = true; };

$('mute').onclick = async () => {
  muted = !muted;
  await room.localParticipant.setMuted('microphone', muted);
  $('mute').textContent = muted ? 'Unmute microphone' : 'Mute microphone';
};
$('leave').onclick = () => room.disconnect();
