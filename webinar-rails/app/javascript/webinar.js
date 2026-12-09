// The webinar page, with @purpleume/rtc from the import map. Presenters
// publish camera, microphone and slides; attendees watch, send questions to
// the presenters, and upvote what is on stage. The server (StageController)
// decides the role and keeps the stage and the votes.
import { PurpleumeError, Room } from '@purpleume/rtc';

const MAX_QUESTION = 300;
const role = document.getElementById('webinar').dataset.role;
const presenter = role === 'presenter';

// The room object changes in place; after these events there is something new to show.
const REFRESH_ON = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'messagesState', 'playbackBlocked'];

const $ = (selector) => document.querySelector(selector);
const ui = {
  status: $('#status'),
  count: $('#count'),
  note: $('#note'),
  slides: $('#slides'),
  play: $('#play'),
  leave: $('#leave'),
  slidesView: $('#slides-view'),
  cameras: $('#cameras'),
  noPresenters: $('#no-presenters'),
  onStage: $('#on-stage'),
  incoming: $('#incoming'),
  ask: $('#ask'),
};

/** @type {Room | null} */
let room = null;
let status = 'Connecting...';
let note = '';
/** Questions waiting for approval (presenters only): { key, text, asker } */
let incoming = [];
/** Questions on stage: { key, text, asker, votes, at } */
let onStage = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isPresenter = (identity) => identity.startsWith('presenter-');

// The session cookie says who this is; Rails checks the CSRF token on every
// POST and DELETE (protect_from_forgery).
const csrf = document.querySelector('meta[name="csrf-token"]')?.content;

function post(path, body, method = 'POST') {
  return fetch(path, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-csrf-token': csrf },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// With getToken, the SDK can fetch a new token when it has to reconnect.
async function getToken() {
  const res = await post('/api/token');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.token;
}

async function start() {
  let r;
  try {
    r = await Room.connect(await getToken(), { getToken, messages: true });
  } catch (err) {
    status = `Could not join: ${message(err)}`;
    return render();
  }
  room = r;
  window.room = r; // for the browser console
  for (const e of REFRESH_ON) r.on(e, render);
  r.on('disconnected', ({ reason }) => {
    status = `The webinar ended for you: ${reason}.`;
    render();
  });
  r.on('message', onMessage);
  status = presenter ? 'Live: you are presenting.' : 'Watching.';
  render();

  // Questions approved before this page joined.
  const res = await fetch('/api/stage', { credentials: 'same-origin', headers: { accept: 'application/json' } });
  if (res.ok) {
    for (const q of (await res.json()).questions) addToStage(q);
    render();
  }
  if (presenter) {
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      note = `Camera or microphone: ${message(err)}`;
    }
    render();
  }
}

function onMessage({ topic, payload, from, participant }) {
  // Questions come from attendees, to presenters only (see `to` in ask()).
  if (topic === 'question' && from && presenter) {
    const q = parse(payload);
    if (!q || typeof q.text !== 'string' || typeof q.id !== 'string') return;
    const key = `${from.identity}:${q.id}`;
    if (!incoming.some((x) => x.key === key) && !onStage.some((x) => x.key === key)) {
      incoming.push({ key, text: q.text.slice(0, MAX_QUESTION), asker: participant?.name ?? from.identity });
    }
  }
  // Stage and votes are sent by the server only: no `from`.
  if (topic === 'stage' && !from) {
    const q = parse(payload);
    if (q && typeof q.key === 'string') addToStage(q);
  }
  if (topic === 'votes' && !from) {
    const v = parse(payload);
    const q = v && onStage.find((x) => x.key === v.key);
    if (q && typeof v.votes === 'number') q.votes = Math.max(q.votes, v.votes);
  }
  render();
}

function addToStage(q) {
  if (!onStage.some((x) => x.key === q.key)) onStage.push({ ...q, votes: Number(q.votes) || 0 });
  incoming = incoming.filter((x) => x.key !== q.key);
}

async function ask(text) {
  // To the presenters only: other attendees do not see unapproved questions.
  const to = [...room.remoteParticipants.values()].filter((p) => isPresenter(p.identity)).map((p) => p.identity).slice(0, 16);
  if (to.length === 0) return say('No presenter is in the room yet.');
  const q = { id: crypto.randomUUID().slice(0, 8), text: text.slice(0, MAX_QUESTION) };
  try {
    try {
      await room.sendMessage(JSON.stringify(q), { topic: 'question', to });
    } catch (err) {
      // Just after messages open, the first send can still meet
      // not_connected: try once more a moment later.
      if (!(err instanceof PurpleumeError && err.code === 'not_connected')) throw err;
      await sleep(500);
      await room.sendMessage(JSON.stringify(q), { topic: 'question', to });
    }
    say('Your question was sent to the presenters.');
  } catch (err) {
    say(`The question was not sent: ${message(err)}`);
  }
}

async function approve(q) {
  const res = await post('/api/stage', q);
  if (!res.ok) say((await res.json().catch(() => ({}))).error ?? 'Not approved.');
}

async function upvote(key) {
  const res = await post('/api/vote', { key });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) say(body.error ?? 'The vote did not count.');
}

async function toggleSlides() {
  try {
    if (room.localParticipant.getPublication('screen')) await room.localParticipant.unpublish('screen');
    // From a click: browsers ask which tab or window to share.
    else await room.localParticipant.publishScreen();
  } catch (err) {
    note = `Share slides: ${message(err)}`;
  }
  render();
}

function say(text) {
  note = text;
  render();
}

// Drawing ---------------------------------------------------------------

/** Elements showing a track: element -> track, so a track is attached once. */
const attached = new Map();

function show(element, track) {
  const current = attached.get(element) ?? null;
  if (current === track) return;
  current?.detach(element);
  track?.attach(element);
  if (track) attached.set(element, track);
  else attached.delete(element);
}

function render() {
  ui.status.textContent = room?.state === 'reconnecting' ? 'Reconnecting...' : status;
  ui.note.textContent = note;
  if (!room) return;
  ui.count.textContent = String(room.remoteParticipants.size + 1);
  ui.play.hidden = room.playbackBlockedElements.length === 0;
  if (ui.slides) {
    ui.slides.hidden = false;
    ui.slides.textContent = room.localParticipant.getPublication('screen') ? 'Stop sharing' : 'Share slides';
  }

  const presenters = [room.localParticipant, ...room.remoteParticipants.values()].filter((p) => isPresenter(p.identity));
  const screen = presenters.map((p) => p.getPublication('screen')).find((pub) => pub?.track);
  ui.slidesView.hidden = !screen;
  show(ui.slidesView.querySelector('video'), screen?.track ?? null);

  // One figure per presenter: camera, microphone (not your own), name.
  const keep = new Set(presenters.map((p) => p.identity));
  for (const fig of ui.cameras.querySelectorAll('figure')) {
    if (!keep.has(fig.dataset.identity)) {
      fig.querySelectorAll('video, audio').forEach((el) => show(el, null));
      fig.remove();
    }
  }
  for (const p of presenters) {
    let fig = ui.cameras.querySelector(`figure[data-identity="${CSS.escape(p.identity)}"]`);
    if (!fig) {
      fig = document.createElement('figure');
      fig.dataset.identity = p.identity;
      const video = document.createElement('video');
      video.playsInline = true;
      video.muted = true;
      const caption = document.createElement('figcaption');
      caption.textContent = p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity);
      fig.append(video, document.createElement('audio'), caption);
      ui.cameras.append(fig);
    }
    const camera = p.getPublication('camera');
    const microphone = p.getPublication('microphone');
    show(fig.querySelector('video'), camera?.track && !camera.muted ? camera.track : null);
    show(fig.querySelector('audio'), !p.isLocal ? (microphone?.track ?? null) : null);
  }
  ui.noPresenters.hidden = presenters.length > 0;

  // Text is set as text, never as HTML.
  ui.onStage.replaceChildren(
    ...[...onStage].sort((a, b) => b.votes - a.votes).map((q) => {
      const li = document.createElement('li');
      li.dataset.key = q.key;
      const who = document.createElement('b');
      who.textContent = `${q.asker}:`;
      const votes = document.createElement('span');
      votes.className = 'votes';
      votes.textContent = `${q.votes} ▲`;
      li.append(who, ' ', q.text, ' ', votes);
      if (!presenter) li.append(' ', button('Upvote', () => upvote(q.key)));
      return li;
    }),
  );

  if (ui.incoming) {
    const items = incoming.map((q) => {
      const li = document.createElement('li');
      const who = document.createElement('b');
      who.textContent = `${q.asker}:`;
      li.append(who, ' ', q.text, ' ', button('Approve', () => approve(q)), ' ', button('Dismiss', () => {
        incoming = incoming.filter((x) => x.key !== q.key);
        render();
      }));
      return li;
    });
    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'wait';
      li.textContent = 'No questions yet.';
      items.push(li);
    }
    ui.incoming.replaceChildren(...items);
  }

  if (ui.ask) {
    const canSend = room.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;
    ui.ask.elements.text.disabled = !canSend;
    ui.ask.querySelector('button').disabled = !canSend;
  }
}

function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', () => void onClick());
  return b;
}

function parse(payload) {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function message(err) {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err);
}

// Buttons ---------------------------------------------------------------

ui.slides?.addEventListener('click', () => void toggleSlides());
ui.play.addEventListener('click', () => void room?.resumePlayback().then(render));
ui.leave.addEventListener('click', () => void room?.disconnect());
$('#sign-out')?.addEventListener('click', async () => {
  await room?.disconnect();
  await post('/api/presenter/session', undefined, 'DELETE').catch(() => {});
  location.href = '/';
});
ui.ask?.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = ui.ask.elements.text.value.trim();
  if (!text) return;
  void ask(text);
  ui.ask.elements.text.value = '';
});
window.addEventListener('pagehide', () => void room?.disconnect());

void start();
