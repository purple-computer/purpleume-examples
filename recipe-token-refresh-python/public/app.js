import { Room, PurpleumeError } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
const time = (ms) => new Date(ms).toLocaleTimeString();

let me;          // the signed-in user: identity, name, room
let roomName;    // the room joined, kept after signing out
let room;
let latest;      // { token, expiresAt } of the newest token
let refreshTimer;
let refreshes = 0;

// One request for a token. The session cookie goes with it, so the server
// knows who is asking; a refused request means the session ended.
// purpleume:excerpt start
async function fetchToken() {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room: roomName }),
  });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error), { status: res.status });
  latest = { token: body.token, expiresAt: Date.now() + body.ttl * 1000 };
  $('token-state').textContent = `Token valid until ${time(latest.expiresAt)}; refreshed ${refreshes} times since joining.`;
  // The next one when three quarters of this one's lifetime have passed.
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, body.ttl * 750);
  return latest.token;
}

async function refresh() {
  try {
    refreshes += 1;
    await fetchToken();
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      // Signed out or no longer a member: leave instead of waiting for the token to run out.
      show('Your access ended, so you left the room.');
      await room?.disconnect();
    } else {
      // Your server could not be reached: try again soon, while the token still works.
      refreshTimer = setTimeout(refresh, 10000);
    }
  }
}

// The SDK calls this when it reconnects after the first token has expired.
// The token fetched ahead of time is already here, so a reconnect does not
// wait for your server.
async function getToken() {
  if (latest && latest.expiresAt - Date.now() > 15000) return latest.token;
  return fetchToken();
}
// purpleume:excerpt end

function signedIn(user) {
  me = user;
  $('sign-in').hidden = !!user;
  $('signed-in').hidden = !user;
  if (user) $('who').textContent = `${user.name}, room ${user.room}`;
}

function reset() {
  clearTimeout(refreshTimer);
  latest = undefined;
  refreshes = 0;
  $('videos').replaceChildren();
  $('join').hidden = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
  $('token-state').textContent = '';
}

$('sign-in').onsubmit = async (e) => {
  e.preventDefault();
  const res = await fetch('/api/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
  });
  const body = await res.json();
  if (!res.ok) return show(body.error);
  show('');
  signedIn(body);
};

$('sign-out').onclick = async () => {
  await fetch('/api/sign-out', { method: 'POST' });
  signedIn(null);
  // Still in the call? The next refresh is refused, and the page leaves then.
  if (room) show('Signed out. You leave the room at the next token refresh.');
};

$('join').onclick = async () => {
  $('join').hidden = true;
  roomName = me.room;
  show('Connecting...');
  try {
    room = await Room.connect(await fetchToken(), { getToken });
    $('leave').hidden = false;
    show(`In ${room.name} as ${room.localParticipant.identity}`);

    room.on('trackSubscribed', ({ track }) => $('videos').append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(`In ${room.name} as ${room.localParticipant.identity} (reconnected)`));
    room.on('disconnected', ({ reason }) => {
      reset();
      room = undefined;
      if (!/access ended/.test($('status').textContent)) show(`Left the room: ${reason}`);
    });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    const camera = await room.localParticipant.publishCamera();
    $('videos').prepend(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message || err));
  }
};

$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};

// Already signed in (the cookie is still there)?
fetch('/api/me').then(async (res) => signedIn((await res.json()).user));
