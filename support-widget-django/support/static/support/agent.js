// The agents' console: see who is waiting, answer, talk. Django's login
// page signs the agent in; the session cookie comes with every request.
import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room = null;
let callId = null;
let timer = null;

// Django's CSRF protection stays on: POSTs send the csrftoken cookie's value
// in the X-CSRFToken header.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

async function api(path, payload) {
  const res = await fetch(`/api/agent/${path}/`, payload === undefined
    ? { credentials: 'same-origin' }
    : {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'X-CSRFToken': csrf() },
        body: JSON.stringify(payload),
      });
  const body = await res.json().catch(() => ({}));
  // The session ended: back to Django's login page.
  if (res.status === 401) location.assign(`/accounts/login/?next=${encodeURIComponent(location.pathname)}`);
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

/** Shows the queue, every 2 seconds. */
async function refresh() {
  clearTimeout(timer);
  try {
    const { waiting } = await api('queue');
    $('empty').hidden = waiting.length > 0;
    $('queue').replaceChildren(...waiting.map((v) => {
      const tr = document.createElement('tr');
      const answer = document.createElement('button');
      answer.textContent = 'Answer';
      answer.disabled = room !== null;
      answer.onclick = () => accept(v);
      const cells = [v.name, v.page || v.site, `${v.waitedSeconds} s`];
      tr.append(...cells.map((text) => Object.assign(document.createElement('td'), { textContent: text })));
      const td = document.createElement('td');
      td.append(answer);
      tr.append(td);
      return tr;
    }));
  } catch (err) {
    show(err.message);
  }
  timer = setTimeout(refresh, 2000);
}

async function accept(visitor) {
  show(`Answering ${visitor.name}...`);
  try {
    const r = await api('accept', { id: visitor.id });
    callId = visitor.id;
    $('visitor').textContent = r.visitor.name;
    $('visitor-page').textContent = r.visitor.page || r.visitor.site;
    // With getToken, the SDK fetches a new token itself when it reconnects.
    room = await Room.connect(r.token, { getToken: async () => (await api('token', { id: callId })).token });

    room.on('trackSubscribed', ({ track }) => {
      const el = track.attach();
      if (track.kind === 'video') $('remote').querySelector('video')?.remove();
      else el.hidden = true;
      $('remote').append(el);
    });
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', () => hangUp('The visitor left.'));
    room.on('disconnected', ({ reason }) => { if (room) hangUp(`The call ended (${reason}).`); });
    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show(''));
    room.on('playbackBlocked', () => { $('sound').hidden = false; });

    $('in-call').hidden = false;
    show('');
    refresh();
    const camera = await room.localParticipant.publishCamera();
    $('local').replaceChildren(camera.track.attach());
    await room.localParticipant.publishMicrophone();
  } catch (err) {
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message);
    if (room) await hangUp(null);
    else refresh();
  }
}

/** Ends the call: the server closes the room, so the visitor's widget leaves too. */
async function hangUp(text) {
  const r = room;
  const id = callId;
  room = null;
  callId = null;
  $('in-call').hidden = true;
  $('remote').replaceChildren();
  $('local').replaceChildren();
  $('sound').hidden = true;
  $('mute').textContent = 'Mute';
  $('camera').textContent = 'Camera off';
  $('screen').textContent = 'Share screen';
  if (text !== null) show(text);
  await r?.disconnect().catch(() => {});
  if (id) await api('end', { id }).catch(() => {});
  refresh();
}

// Signing out (a form posted to Django's logout view) hangs up first.
$('sign-out').addEventListener('submit', async (event) => {
  if (!room) return;
  event.preventDefault();
  await hangUp('');
  event.target.submit();
});

$('hang-up').onclick = () => hangUp('Call ended.');
$('mute').onclick = async () => {
  const muted = $('mute').textContent === 'Mute';
  await room.localParticipant.setMuted('microphone', muted);
  $('mute').textContent = muted ? 'Unmute' : 'Mute';
};
$('camera').onclick = async () => {
  const off = $('camera').textContent === 'Camera off';
  await room.localParticipant.setMuted('camera', off);
  $('camera').textContent = off ? 'Camera on' : 'Camera off';
};
// Only the agent's token allows the screen source.
$('screen').onclick = async () => {
  try {
    if ($('screen').textContent === 'Share screen') {
      const pub = await room.localParticipant.publishScreen({ contentHint: 'detail' });
      $('screen').textContent = 'Stop sharing';
      // Stopping from the browser's own controls unpublishes the track.
      pub.track.mediaStreamTrack?.addEventListener('ended', () => { $('screen').textContent = 'Share screen'; });
    } else {
      await room.localParticipant.unpublish('screen');
      $('screen').textContent = 'Share screen';
    }
  } catch (err) {
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message);
  }
};
$('sound').onclick = async () => {
  await room.resumePlayback();
  $('sound').hidden = room.playbackBlockedElements.length === 0;
};

refresh();
