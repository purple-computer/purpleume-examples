// The show page: joining, then the studio (host) or the watch page (viewers).
// Plain JavaScript with the browser SDK, bundled by Vite.
import { PurpleumeError, Room } from '@purpleume/rtc';

import { isHost, price, readMessage, stockLine } from './format.js';

const $ = (id) => document.getElementById(id);

let room;
let role;
let myName;
let card = null;
let checkout = null;
let status = 'Connecting...';

function message(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
}

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
}

// Called to join and again when a reconnect needs a fresh token. The server
// reads the role and the name from the signed cookie.
async function getToken() {
  const r = await post('/api/token', {});
  if (!r.ok) throw new Error(r.body.error ?? `The server answered ${r.status}.`);
  return r.body.token;
}

// --- joining ------------------------------------------------------------------

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  $('error').textContent = '';
  $('join').disabled = true;
  const r = await post('/api/join', { name: $('name').value, passcode: $('passcode').value });
  if (!r.ok) {
    $('error').textContent = r.body.error ?? r.body.message ?? `The server answered ${r.status}.`;
    $('join').disabled = false;
    return;
  }
  role = r.body.role;
  myName = r.body.name;
  $('start').hidden = true;
  $('show').hidden = false;
  $('show').className = role;
  $('studio').hidden = role !== 'host';
  await start();
};

async function start() {
  try {
    room = await Room.connect(await getToken(), { getToken, messages: true });
  } catch (err) {
    status = `Could not join: ${message(err)}`;
    return render();
  }
  for (const name of ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked']) {
    room.on(name, render);
  }
  room.on('disconnected', ({ reason }) => {
    status = `The show ended for you: ${reason}.`;
    render();
  });
  room.on('message', (m) => {
    const what = readMessage(m);
    if (what?.kind === 'card') card = what.card;
    if (what?.kind === 'comment') addComment(what.comment);
    if (what?.kind === 'pin') showPin(what.pin);
    render();
  });
  status = role === 'host' ? 'You are live.' : 'Watching.';
  // A viewer who joins after Show now reads the card on screen.
  const res = await fetch('/api/show', { headers: { accept: 'application/json' } });
  if (res.ok) card = (await res.json()).card;
  render();
  if (role === 'host') {
    try {
      // Simulcast is on for cameras: each viewer receives the layer that fits.
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (err) {
      note(`Camera or microphone: ${message(err)}`);
    }
  }
  render();
}

// --- drawing ------------------------------------------------------------------

function note(text) {
  $('note').textContent = text;
}

function render() {
  if (!room) {
    $('status').textContent = status;
    return;
  }
  $('status').textContent = room.state === 'reconnecting' ? 'Reconnecting...' : status;
  $('watching').textContent = `${room.remoteParticipants.size + 1} watching`;

  // The host's camera and microphone, wherever the host is.
  const host = [room.localParticipant, ...room.remoteParticipants.values()].find((p) => isHost(p.identity));
  const camera = host?.getPublication('camera');
  const video = $('video');
  const track = camera?.track && !camera.muted ? camera.track : undefined;
  if (track && video.dataset.sid !== track.sid) {
    track.attach(video);
    video.dataset.sid = track.sid;
    video.play().catch(() => {});
  }
  if (!track && video.dataset.sid) {
    video.srcObject = null;
    delete video.dataset.sid;
  }
  video.hidden = !track;
  $('no-video').hidden = !!track;
  $('no-video').textContent = host ? 'Camera off' : 'The show starts soon';
  const microphone = host && !host.isLocal ? host.getPublication('microphone') : undefined;
  const audio = $('audio');
  if (microphone?.track && audio.dataset.sid !== microphone.track.sid) {
    audio.replaceChildren(microphone.track.attach());
    audio.dataset.sid = microphone.track.sid;
  }
  if (!microphone?.track && audio.dataset.sid) {
    audio.replaceChildren();
    delete audio.dataset.sid;
  }

  $('card').hidden = !card;
  if (card) {
    $('card-name').textContent = card.name;
    $('card-price').textContent = price(card);
    $('card-stock').textContent = stockLine(card);
    $('buy').hidden = role !== 'viewer';
    $('buy').disabled = card.stock <= 0;
  }
  $('sheet').hidden = !checkout;
  if (checkout) $('sheet-text').textContent = `${checkout.name}, ${price(checkout)}`;
  for (const button of document.querySelectorAll('#products button')) {
    button.textContent = card?.id === button.dataset.product ? 'On screen' : 'Show now';
  }

  const canComment = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;
  $('comment-text').disabled = !canComment;
  $('send').disabled = !canComment;
  $('play').hidden = room.playbackBlockedElements.length === 0;
}

function addComment(c) {
  const li = document.createElement('li');
  // Text is put in as text, never as HTML.
  li.append(Object.assign(document.createElement('b'), { textContent: `${c.from}:` }), ` ${c.text} `);
  if (role === 'host' && c.identity !== room.localParticipant.identity) {
    const pin = Object.assign(document.createElement('button'), { textContent: 'Pin' });
    pin.onclick = () => void pinComment(c);
    li.append(pin);
  }
  $('comments').append(li);
  while ($('comments').children.length > 50) $('comments').firstElementChild.remove();
}

function showPin(p) {
  $('pinned-from').textContent = `${p.from}:`;
  $('pinned-text').textContent = p.text;
  $('pinned').hidden = false;
}

// --- actions ------------------------------------------------------------------

$('products').onclick = async (event) => {
  const productId = event.target.dataset?.product;
  if (!productId) return;
  const r = await post('/api/show', { productId });
  if (!r.ok) return note(r.body.error ?? 'Not shown.');
  // REST messages reach everyone, the host's page too; set it here anyway.
  card = r.body.card;
  render();
};

// A message sent right after joining can fail with not_connected while the
// message channel opens: try again a few times before giving up.
async function sendWithRetry(payload, options) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await room.sendMessage(payload, options);
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

$('comment').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('comment-text').value.trim().slice(0, 200);
  if (!text) return;
  $('comment-text').value = '';
  try {
    await sendWithRetry(text, { topic: 'comment' });
    // Your own messages do not come back to you.
    addComment({ from: `${myName} (you)`, identity: room.localParticipant.identity, text });
  } catch (err) {
    note(`Not sent: ${message(err)}`);
  }
};

async function pinComment(c) {
  const p = { from: c.from, text: c.text };
  try {
    await sendWithRetry(JSON.stringify(p), { topic: 'pin' });
    showPin(p);
  } catch (err) {
    note(`Not pinned: ${message(err)}`);
  }
}

$('buy').onclick = () => {
  checkout = card;
  render();
};
$('cancel').onclick = () => {
  checkout = null;
  render();
};
$('confirm').onclick = async () => {
  const r = await post('/api/buy', { productId: checkout.id });
  checkout = null;
  note(r.ok ? `Thank you! Order ${String(r.body.order.id).slice(0, 12)} is placed.` : (r.body.error ?? 'The order did not go through.'));
  if (r.ok) card = r.body.card;
  render();
};
$('play').onclick = async () => {
  await room.resumePlayback();
  render();
};
