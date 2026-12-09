// The studio panel: the listener count and on-air state, the now-playing
// title, and the listeners' requests (it joins the room with a message-only token).
import { PurpleumeError, Room } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const note = (text) => void ($('note').textContent = text);
const message = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));

async function api(path, init = {}) {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body;
}

async function refresh() {
  try {
    const { listeners, onAir } = await api('/api/studio/listeners');
    $('on-air').textContent = onAir ? 'On air' : 'Off air (start studio.mjs)';
    $('listeners').textContent = `${listeners} listening`;
  } catch (err) {
    note(message(err));
  }
}

async function openPanel() {
  $('sign-in').hidden = true;
  $('panel').hidden = false;
  const station = await api('/api/station');
  $('title').value = station.nowPlaying;
  refresh();
  setInterval(refresh, 10_000);
  const token = async () => (await api('/api/studio/token', { method: 'POST' })).token;
  try {
    const room = await Room.connect(await token(), { getToken: token, messages: true });
    $('requests-state').textContent = 'Reading requests.';
    room.on('message', ({ topic, payload, from }) => {
      if (topic !== 'requests' || !from) return;
      const li = document.createElement('li');
      li.textContent = `${new Date().toLocaleTimeString()} ${payload.slice(0, 200)}`;
      $('requests').prepend(li);
    });
    room.on('disconnected', ({ reason }) => void ($('requests-state').textContent = `Not reading requests (${reason}). Reload the page.`));
  } catch (err) {
    $('requests-state').textContent = `Could not join to read requests: ${message(err)}`;
  }
}

$('sign-in').onsubmit = async (event) => {
  event.preventDefault();
  try {
    await api('/api/studio/session', { method: 'POST', body: JSON.stringify({ passcode: $('passcode').value }) });
    note('');
    openPanel();
  } catch (err) {
    note(message(err));
  }
};
$('now-form').onsubmit = async (event) => {
  event.preventDefault();
  try {
    const { sent } = await api('/api/studio/nowplaying', { method: 'POST', body: JSON.stringify({ title: $('title').value }) });
    note(sent ? '' : 'Saved. Nobody is in the room yet; listeners get it when they join.');
  } catch (err) {
    note(message(err));
  }
};
$('sign-out').onclick = async () => {
  await api('/api/studio/session', { method: 'DELETE' });
  location.reload();
};

try {
  const { signedIn } = await api('/api/studio/session');
  if (signedIn) openPanel();
  else $('sign-in').hidden = false;
} catch (err) {
  note(message(err));
}
