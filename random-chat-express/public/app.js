// The page: searching, the call, Next, Report and the chat. The browser SDK
// comes from /rtc.js, which the server serves from node_modules.
import { PurpleumeError, Room } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long to wait for the other person to join the room before moving on. */
const PEER_TIMEOUT_MS = 15_000;

// Every search, call and stop gets a new number. Work started for an older
// number stops as soon as it notices.
let generation = 0;
let room = null;

const post = (path) => fetch(path, { method: 'POST' });

// With getToken, the SDK fetches a new token itself when it reconnects.
async function getToken() {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

function show(text, phase) {
  $('status').textContent = text;
  if (!phase) return;
  document.body.dataset.phase = phase;
  const inCall = phase === 'connecting' || phase === 'talking';
  $('start').hidden = inCall || phase === 'searching';
  $('next').hidden = !inCall;
  $('report').hidden = phase !== 'talking';
  $('stop').hidden = phase === 'idle' || phase === 'stopped';
  $('chat').hidden = !inCall;
}

const message = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));

async function hangUp() {
  const r = room;
  room = null;
  // disconnect() tells the server at once, so the other person sees us leave.
  if (r) await r.disconnect();
  await post('/api/leave');
  for (const id of ['them', 'you']) $(id).querySelector('.video').replaceChildren();
  $('lines').replaceChildren();
  $('unmute').hidden = true;
}

// Long polling: each request is held by the server until a partner turns up,
// or for 25 seconds, and the loop asks again.
async function search(gen, why) {
  show(`Looking for someone... ${why}`.trim(), 'searching');
  while (gen === generation) {
    let res;
    try {
      res = await post('/api/match');
    } catch {
      await sleep(2000);
      continue;
    }
    if (gen !== generation) return;
    const body = await res.json().catch(() => ({}));
    if (res.status === 403) return stopWith('You cannot be matched right now: you were reported or flagged by moderation.');
    if (res.status === 429) { await sleep(5000); continue; }
    if (!res.ok) return stopWith(body.error ?? `The server answered ${res.status}.`);
    if (body.status === 'matched') return connect(gen, body.token);
  }
}

async function connect(gen, token) {
  show('Connecting...', 'connecting');
  let r;
  try {
    r = await Room.connect(token, { getToken, messages: true });
  } catch (err) {
    if (gen !== generation) return;
    return next(`Could not connect: ${message(err)}`);
  }
  if (gen !== generation) return r.disconnect();
  room = r;

  r.on('trackSubscribed', ({ track }) => {
    const el = track.attach();
    if (track.kind === 'video') $('them').querySelector('.video').replaceChildren(el);
    else { el.hidden = true; document.body.append(el); }
  });
  r.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
  r.on('participantJoined', () => { if (gen === generation) show('Connected. Say hello.', 'talking'); });
  r.on('participantLeft', ({ reason }) => {
    if (gen !== generation) return;
    void next(reason === 'kicked' || reason === 'banned' ? 'The other person was removed.' : 'The other person left.');
  });
  r.on('message', ({ payload, topic, from }) => {
    if (from && topic === 'chat') addLine('them', payload);
  });
  r.on('playbackBlocked', () => { $('unmute').hidden = false; });
  r.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    if (error?.reason === 'spending_limit') return stopWith('Video chat is not available right now: this site reached its monthly spending limit.');
    // Removed by the server: reported, or flagged by moderation.
    if (reason === 'kicked') return stopWith(`You were removed from the call${error?.reason ? ` (${error.reason})` : ''}.`);
    void next(`The call ended: ${reason}.`);
  });

  if (r.remoteParticipants.size > 0) show('Connected. Say hello.', 'talking');
  try {
    const camera = await r.localParticipant.publishCamera();
    $('you').querySelector('.video').replaceChildren(camera.track.attach());
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    if (gen !== generation) return;
    return stopWith(`Camera or microphone: ${message(err)}`);
  }

  // The other person may have closed the page just after the match.
  await sleep(PEER_TIMEOUT_MS);
  if (gen === generation && room === r && r.remoteParticipants.size === 0) void next('The other person did not connect.');
}

async function next(why) {
  const gen = ++generation;
  await hangUp();
  if (gen === generation) void search(gen, why);
}

async function stopWith(why) {
  ++generation;
  await hangUp();
  show(`Stopped. ${why}`.trim(), 'stopped');
}

function addLine(from, text) {
  const li = document.createElement('li');
  li.className = from;
  li.textContent = `${from === 'you' ? 'You' : 'Stranger'}: ${text}`;
  $('lines').append(li);
}

$('adult').onchange = () => { $('start').disabled = !$('adult').checked; };
$('preview-btn').onclick = async () => {
  try {
    $('preview').srcObject = await navigator.mediaDevices.getUserMedia({ video: true });
  } catch (err) {
    show(`Camera: ${err.message}`);
  }
};
$('start').onclick = () => {
  // The preview's camera is released: the SDK opens its own.
  $('preview').srcObject?.getTracks().forEach((t) => t.stop());
  $('rules').hidden = true;
  void search(++generation, '');
};
$('next').onclick = () => void next('You skipped.');
$('stop').onclick = () => void stopWith('');
$('report').onclick = async () => {
  const res = await post('/api/report');
  await next(res.ok ? 'Thank you. The person you reported was removed.' : 'The report did not go through.');
};
$('unmute').onclick = async () => {
  await room?.resumePlayback();
  $('unmute').hidden = true;
};
$('chat-form').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('chat-input').value.trim();
  if (!room || !text) return;
  try {
    await room.sendMessage(text, { topic: 'chat' });
    addLine('you', text);
    $('chat-input').value = '';
  } catch (err) {
    show(`The message was not sent: ${message(err)}`);
  }
};
// Leaving the page leaves the line and the call.
window.addEventListener('pagehide', () => navigator.sendBeacon('/api/leave'));
show('Press Start to meet someone.', 'idle');
