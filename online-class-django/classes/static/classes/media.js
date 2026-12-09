// Pieces shared by the teacher's and the students' views.
import { PurpleumeError, Room } from '@purpleume/rtc';

export const $ = (id) => document.getElementById(id);

/** The room object changes in place. These are the events after which the page has something new to show. */
export const REFRESH_ON = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

// Django's CSRF protection stays on: POSTs carry the csrftoken cookie's value.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

export function post(path, data) {
  return fetch(path, {
    method: 'POST',
    headers: { 'X-CSRFToken': csrf(), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
  });
}

/** With getToken, the SDK can fetch a new token when it has to reconnect. */
export async function getToken() {
  const res = await post('/api/token');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data.token;
}

/**
 * Connects to one room at a time. Two connections with the same identity
 * replace each other, so a join waits until the one before it has connected
 * (or failed), and a room that is no longer wanted by then is left before the
 * next join starts.
 */
export class ConnectQueue {
  last = Promise.resolve();

  /** The room, or null when `wanted()` turned false meanwhile. */
  connect(options, wanted) {
    const run = this.last.then(async () => {
      if (!wanted()) return null;
      const room = await Room.connect(await getToken(), { ...options, getToken });
      if (wanted()) return room;
      await room.disconnect();
      return null;
    });
    this.last = run.catch(() => null);
    return run;
  }
}

export function message(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err?.message ?? String(err));
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err) {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
export function moderationPaused(room) {
  if (!room) return false;
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused' || p.getPublication('screen')?.moderation === 'paused');
}

export const MUTED_BY_TEACHER = 'The teacher has muted your microphone.';

/** Mutes or unmutes your microphone. Returns what to tell the user when it did not work, or ''. */
export async function toggleMicrophone(room) {
  const mic = room.localParticipant.getPublication('microphone');
  if (!mic) return '';
  try {
    await room.localParticipant.setMuted('microphone', !mic.muted);
    return '';
  } catch (err) {
    // The server has muted the microphone (the teacher stopped you speaking):
    // only the server can lift that, so unmuting is refused.
    if (err instanceof PurpleumeError && err.code === 'forbidden') return MUTED_BY_TEACHER;
    return `Microphone: ${message(err)}`;
  }
}

function attach(el, track) {
  if (el.track === track) return;
  el.track?.detach(el);
  // attach() is what lets the SDK blur or black out flagged video.
  if (track) track.attach(el);
  el.track = track;
  el.hidden = !track;
}

/**
 * Draws tiles into `container`, one per spec: { key, participant, label,
 * source = 'camera', withAudio = true }. Tiles are kept between draws, so
 * video keeps playing.
 */
export function drawTiles(container, specs) {
  const keep = new Set();
  for (const { key, participant, label, source = 'camera', withAudio = true } of specs) {
    let fig = [...container.children].find((f) => f.dataset.key === key);
    if (!fig) {
      fig = document.createElement('figure');
      fig.dataset.key = key;
      fig.innerHTML = '<video playsinline muted autoplay></video><div class="no-video"></div><audio></audio><figcaption></figcaption>';
    }
    container.append(fig); // keeps the order of the specs
    keep.add(fig);
    fig.dataset.source = source;
    fig.dataset.identity = participant?.identity ?? '';
    const video = participant?.getPublication(source);
    const microphone = participant?.getPublication('microphone');
    const videoTrack = video?.track && !video.muted ? video.track : undefined;
    attach(fig.querySelector('video'), videoTrack);
    fig.querySelector('.no-video').hidden = Boolean(videoTrack);
    // You do not hear yourself.
    attach(fig.querySelector('audio'), withAudio && participant && !participant.isLocal ? microphone?.track : undefined);
    // Your own microphone tells whether the server muted it.
    const mutedByServer = participant?.isLocal === true && microphone?.mutedByServer === true;
    let text = label;
    if (mutedByServer) text += ' (muted by the teacher)';
    else if (microphone?.muted) text += ' (muted)';
    if (video?.moderation === 'flagged') text += participant.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation';
    fig.querySelector('figcaption').textContent = text;
  }
  for (const fig of [...container.children]) {
    if (keep.has(fig)) continue;
    for (const el of fig.querySelectorAll('video, audio')) el.track?.detach(el);
    fig.remove();
  }
}

/** Draws the buttons of the controls row: [label, onClick, { disabled }] or null to skip. */
export function drawControls(buttons) {
  $('controls').replaceChildren(
    ...buttons.filter(Boolean).map(([label, onClick, options = {}]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.disabled = Boolean(options.disabled);
      b.onclick = () => void onClick();
      return b;
    }),
  );
}

/** Adds a line to the chat. Text goes in as text, never as HTML. */
export function addLine(who, text, mine) {
  const li = document.createElement('li');
  if (mine) li.className = 'mine';
  const b = document.createElement('b');
  b.textContent = `${who}:`;
  li.append(b, ` ${text}`);
  $('lines').append(li);
  li.scrollIntoView({ block: 'nearest' });
}

/** Shows the chat and sends what is typed with `send(text)`. */
export function setUpChat(send) {
  $('chat').hidden = false;
  $('lines').replaceChildren();
  $('chat-form').onsubmit = (e) => {
    e.preventDefault();
    const text = $('chat-text').value.slice(0, 500);
    $('chat-text').value = '';
    if (text.trim()) void send(text);
  };
}

export function chatCanSend(room) {
  const can = Boolean(room) && room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;
  $('chat-text').disabled = !can;
  $('chat-send').disabled = !can;
}

/** Sends a message; the first one right after the messages open can fail with not_connected, so it tries again once. */
export async function sendMessage(room, payload, options) {
  try {
    await room.sendMessage(payload, options);
  } catch (err) {
    if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
    await new Promise((r) => setTimeout(r, 500));
    await room.sendMessage(payload, options);
  }
}

/** Clears what a teacher or a student view left on the page. */
export function clearClass() {
  for (const id of ['main', 'side']) drawTiles($(id), []);
  $('controls').replaceChildren();
  $('lines').replaceChildren();
  $('student-list').replaceChildren();
  $('students').hidden = true;
  $('chat').hidden = true;
  $('code-line').hidden = true;
  $('paused').hidden = true;
  $('status').textContent = '';
}
