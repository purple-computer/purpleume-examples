// The page's side of a call. It asks the server about calls once a second and
// shows the screen that fits: the matches, an incoming or outgoing call, or
// the call itself. In your app, ringing may come through push notifications
// or a WebSocket instead; the server stays the only place a call changes.
import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);

// Django's CSRF protection stays on: every POST sends the csrftoken cookie's
// value in the X-CSRFToken header.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

async function post(path, body, extra = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrftoken': csrf() },
    body: JSON.stringify(body ?? {}),
    credentials: 'same-origin',
    ...extra,
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

let call = null; // the server's view of the latest call
let left = null; // { id, note }: a call this page has left already, and why
let room = null; // the purpleUMe room while in a call
let joinedFor = null; // the call id the room belongs to
let timer = null;

const ENDED = {
  canceled: (c) => (c.endedByMe ? 'Call canceled.' : `${c.peer.name} canceled the call.`),
  declined: (c) => (c.endedByMe ? 'Call declined.' : `${c.peer.name} declined the call.`),
  missed: (c) => (c.direction === 'incoming' ? `You missed a call from ${c.peer.name}.` : `${c.peer.name} did not answer.`),
  hung_up: (c) => (c.endedByMe ? 'Call ended.' : `${c.peer.name} hung up.`),
  lost: () => 'The call ended: the connection was lost.',
  reported: (c) => (c.endedByMe ? `You reported ${c.peer.name}. Thank you; the call has ended.` : 'The call ended.'),
  moderation: () => 'The call ended because of a video that breaks the rules.',
};

function show(section) {
  for (const id of ['home', 'incoming', 'outgoing', 'call']) $(id).hidden = id !== section;
  if (call) for (const el of document.querySelectorAll('[data-peer]')) el.textContent = call.peer.name;
}

function render() {
  const gone = call && left?.id === call.id;
  if (call && !gone && call.state === 'ringing') return show(call.direction === 'incoming' ? 'incoming' : 'outgoing');
  if (call && !gone && call.state === 'active') {
    show('call');
    if (joinedFor !== call.id) join(call);
    return;
  }
  show('home');
  $('note').textContent = gone ? left.note : call?.state === 'ended' ? (ENDED[call.reason]?.(call) ?? 'The call ended.') : '';
}

async function poll() {
  for (;;) {
    const res = await fetch('/api/call/', { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
    if (res?.status === 401) return location.reload();
    if (res?.ok) {
      call = (await res.json()).call;
      render();
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Leaves the room once, with the words to show.
async function leave(note) {
  if (!joinedFor) return;
  left = { id: joinedFor, note };
  const r = room;
  room = null;
  joinedFor = null;
  clearInterval(timer);
  await r?.disconnect();
  render();
}

async function join(c) {
  joinedFor = c.id;
  $('call-status').textContent = 'Connecting...';
  $('mute').textContent = 'Mute';
  $('camera').textContent = 'Camera off';
  for (const id of ['remote-hidden', 'local-hidden', 'paused', 'sound']) $(id).hidden = true;
  // The server mints the token for this call's room and the signed-in user,
  // only for the two people in an answered call. getToken lets the SDK fetch
  // a new one when it reconnects.
  const getToken = async () => {
    const res = await post(`/api/calls/${encodeURIComponent(c.id)}/token/`);
    if (!res.ok) throw new Error(res.data.error ?? `token: HTTP ${res.status}`);
    return res.data.token;
  };
  try {
    const r = await Room.connect(await getToken(), { getToken });
    if (joinedFor !== c.id) return r.disconnect(); // ended while connecting
    room = r;
    const started = Date.now();
    timer = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      $('timer').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }, 1000);
    $('call-status').textContent = r.remoteParticipants.size ? '' : `Waiting for ${c.peer.name}...`;
    r.on('participantJoined', () => { $('call-status').textContent = ''; });
    r.on('trackSubscribed', ({ track }) => track.attach(track.kind === 'video' ? $('remote-video') : $('remote-audio')));
    r.on('participantLeft', ({ reason }) => {
      // replaced: the same person joined again from another device.
      if (reason === 'replaced') return;
      leave(reason === 'kicked' || reason === 'banned' || reason === 'moderation' ? 'The call ended.' : `${c.peer.name} hung up.`);
    });
    r.on('disconnected', ({ reason }) => {
      if (reason === 'client_initiated') return;
      // kicked: the server removed us (a report, or moderation).
      leave(reason === 'kicked' ? 'You were removed from the call.' : `The call ended: ${reason}`);
      if (reason !== 'kicked') post(`/api/calls/${encodeURIComponent(c.id)}/end/`);
    });
    // Moderation blurs or blacks out flagged video by itself; the page says why.
    r.on('moderation', ({ participant, state }) => {
      const mine = participant.identity === r.localParticipant.identity;
      if (state === 'flagged' || state === 'clear') $(mine ? 'local-hidden' : 'remote-hidden').hidden = state !== 'flagged';
      // The account's moderation is paused (the Free plan's monthly limit, or a sign-up under review).
      if (state === 'paused' || state === 'resumed') $('paused').hidden = state !== 'paused';
    });
    r.on('playbackBlocked', () => { $('sound').hidden = false; });
    const camera = await r.localParticipant.publishCamera();
    camera.track.attach($('local-video'));
    await r.localParticipant.publishMicrophone();
  } catch (err) {
    await leave(`The call ended: ${err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message}`);
    post(`/api/calls/${encodeURIComponent(c.id)}/end/`);
  }
}

for (const button of document.querySelectorAll('[data-call]')) {
  button.disabled = false;
  button.onclick = async () => {
    $('note').textContent = '';
    const res = await post('/api/calls/', { to: Number(button.dataset.call) });
    const name = button.dataset.name;
    if (res.ok) { call = res.data.call; return render(); }
    $('note').textContent =
      res.data.error === 'busy' ? `${name} is in another call, or you are.`
        : res.data.error === 'blocked' ? `You cannot call ${name}.`
          : res.data.error ?? `The server answered ${res.status}.`;
  };
}

$('accept').onclick = async () => {
  const res = await post(`/api/calls/${encodeURIComponent(call.id)}/accept/`);
  if (res.ok) { call = res.data.call; render(); } else $('note').textContent = 'The call is no longer ringing.';
};
const endCall = async () => {
  const res = await post(`/api/calls/${encodeURIComponent(call.id)}/end/`);
  if (res.ok) { call = res.data.call; render(); }
};
$('decline').onclick = endCall;
$('cancel').onclick = endCall;
$('hang-up').onclick = async () => {
  const id = joinedFor;
  await leave('Call ended.');
  await post(`/api/calls/${encodeURIComponent(id)}/end/`);
};
$('report').onclick = async () => {
  if (!confirm(`Report ${call.peer.name} and end the call?`)) return;
  const id = joinedFor;
  // Report first: the server removes the other person while they are still in the room.
  const res = await post(`/api/calls/${encodeURIComponent(id)}/report/`);
  await leave(res.ok ? `You reported ${call.peer.name}. Thank you; the call has ended.` : 'The report did not go through.');
};
$('mute').onclick = async () => {
  const muted = $('mute').textContent === 'Mute';
  await room?.localParticipant.setMuted('microphone', muted);
  $('mute').textContent = muted ? 'Unmute' : 'Mute';
};
$('camera').onclick = async () => {
  const off = $('camera').textContent === 'Camera off';
  await room?.localParticipant.setMuted('camera', off);
  $('camera').textContent = off ? 'Camera on' : 'Camera off';
};
$('sound').onclick = async () => {
  await room?.resumePlayback();
  $('sound').hidden = room ? room.playbackBlockedElements.length === 0 : true;
};
// Closing the page ends the call or the ringing.
window.addEventListener('pagehide', () => {
  if (call && call.state !== 'ended') post(`/api/calls/${encodeURIComponent(call.id)}/end/`, {}, { keepalive: true });
});

poll();
