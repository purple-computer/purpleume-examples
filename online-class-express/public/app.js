// The page for the teacher and the students. The browser SDK comes from
// /rtc.js, which the server serves from node_modules.
import { PurpleumeError, Room } from '/rtc.js';

const $ = (id) => document.getElementById(id);
const TEACHER = 'teacher';
const MUTED_BY_TEACHER = 'The teacher has muted your microphone.';
// The room object changes in place. After these events there is something new to show.
const REFRESH_ON = [
  'participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed',
  'trackUnsubscribed', 'trackMuted', 'moderation', 'trackModerationStatus', 'reconnecting',
  'reconnected', 'playbackBlocked', 'messagesState',
];

const state = {
  role: null, // 'teacher' or 'student'
  code: '',
  name: '',
  phase: 'connecting', // 'connecting', 'live', 'stopped'
  room: null,
  hands: new Set(), // teacher: students with a raised hand
  pending: new Set(), // teacher: students just allowed, until they publish
  hand: false, // student: my hand is up
};
// Every join and leave gets a new number. Work started for an older number
// stops as soon as it notices.
let generation = 0;

const post = (path, body) =>
  fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

// With getToken, the SDK fetches a new token itself when it reconnects.
async function getToken() {
  const res = await post('/api/token');
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

const message = (err) => (err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err?.message ?? err));
/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
const spendingLimit = (err) => err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');

function note(text) {
  $('note').textContent = text;
}

/** Back to the forms, with a reason. */
function home(why) {
  state.role = null;
  $('class').hidden = true;
  $('home').hidden = false;
  note(why);
}

// ---- Joining ----

/**
 * Joins the class with a new token. For a student, the token says whether
 * they may publish: to start or stop speaking, the page joins again.
 */
async function join(why) {
  const gen = ++generation;
  await hangUp();
  state.phase = 'connecting';
  note(why);
  render();

  let room;
  try {
    room = await Room.connect(await getToken(), { getToken, messages: true });
  } catch (err) {
    if (gen !== generation) return;
    state.phase = 'stopped';
    if (spendingLimit(err)) note('The class is not available right now: this site reached its monthly spending limit.');
    else if (message(err).includes('has ended')) return home('The class has ended.');
    else note(`Could not connect: ${message(err)}`);
    return render();
  }
  // A newer join or a leave started meanwhile: two connections with the same
  // identity would replace each other.
  if (gen !== generation) return room.disconnect();
  state.room = room;
  state.hand = false;

  for (const event of REFRESH_ON) room.on(event, render);
  room.on('participantLeft', ({ participant }) => {
    state.hands.delete(participant.identity);
    state.pending.delete(participant.identity);
  });
  room.on('trackPublished', ({ participant }) => state.pending.delete(participant.identity));
  room.on('message', ({ payload, topic, from, participant }) => {
    if (topic === 'speak') {
      // Only the server may say this; it sends without `from`. The token is
      // what really decides: a page that rejoins without permission gets a
      // token without the publish grant.
      if (!from && state.role === 'student') void join(speakNote(payload));
      return;
    }
    if (!from) return;
    if (topic === 'chat') addLine(from.identity === TEACHER ? 'Teacher' : (participant?.name ?? 'A student'), payload);
    if (topic === 'hand' && state.role === 'teacher') {
      let raised = false;
      try {
        raised = JSON.parse(payload).raised === true;
      } catch {
        // Not ours: ignore it.
      }
      if (raised) state.hands.add(from.identity);
      else state.hands.delete(from.identity);
      render();
    }
  });
  let messagesWereOpen = room.messagesState === 'open';
  room.on('messagesState', ({ state: s }) => {
    // Messages that arrive while they reconnect are lost. Ask the server
    // whether the teacher changed anything meanwhile.
    if (s === 'open' && messagesWereOpen && state.role === 'student') void checkPermission(gen);
    if (s === 'open') messagesWereOpen = true;
  });
  room.on('disconnected', ({ reason, error }) => {
    if (gen !== generation) return;
    state.room = null;
    if (reason === 'room_closed' && state.role === 'student') return home('The class has ended.');
    state.phase = 'stopped';
    if (spendingLimit(error)) note('The class was closed: the purpleUMe account reached its monthly spending limit.');
    else if (reason === 'kicked') note('You were removed from the class.');
    else if (reason === 'replaced') note('You opened the class in another window.');
    else note(`Disconnected: ${reason}.`);
    render();
  });

  state.phase = 'live';
  render();
  if (room.localParticipant.permissions.canPublish) {
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === generation) note(`Camera or microphone: ${message(err)}`);
    }
    render();
  }
}

async function hangUp() {
  const r = state.room;
  state.room = null;
  // disconnect() tells the server at once, so the others see us leave.
  if (r) await r.disconnect();
}

async function checkPermission(gen) {
  const res = await fetch('/api/me');
  if (gen !== generation || !res.ok) return;
  const { role, allowed } = await res.json();
  if (role !== 'student') return;
  const canPublish = state.room?.localParticipant.permissions.canPublish ?? false;
  if (allowed !== canPublish) void join(speakNote(JSON.stringify({ allowed })));
}

function speakNote(payload) {
  try {
    return JSON.parse(payload).allowed === true ? 'The teacher let you speak.' : 'The teacher stopped you speaking.';
  } catch {
    return '';
  }
}

// ---- Actions ----

async function setSpeaking(student, allowed) {
  const res = await post('/api/speak', { identity: student.identity, allowed });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return note(body.error ?? `The server answered ${res.status}.`);
  state.hands.delete(student.identity);
  if (allowed) state.pending.add(student.identity);
  else state.pending.delete(student.identity);
  note(body.delivered ? '' : `${student.name ?? 'The student'} did not get the message. Try again in a moment.`);
  render();
}

async function raiseHand(raised) {
  try {
    await state.room?.sendMessage(JSON.stringify({ raised }), { topic: 'hand', to: TEACHER });
    state.hand = raised;
  } catch (err) {
    note(`The teacher did not get it: ${message(err)}`);
  }
  render();
}

async function toggleMic() {
  const mic = state.room?.localParticipant.getPublication('microphone');
  if (!mic) return;
  try {
    await state.room.localParticipant.setMuted('microphone', !mic.muted);
  } catch (err) {
    // The server has muted the microphone (the teacher stopped you speaking):
    // only the server can lift that, so unmuting is refused.
    note(err instanceof PurpleumeError && err.code === 'forbidden' ? MUTED_BY_TEACHER : `Microphone: ${message(err)}`);
  }
  render();
}

async function shareScreen(on) {
  const me = state.room?.localParticipant;
  try {
    // From the click handler: browsers open the picker only for a user action.
    if (on) await me?.publishScreen({ contentHint: 'detail' });
    else await me?.unpublish('screen');
  } catch (err) {
    note(`Screen share: ${message(err)}`);
  }
  render();
}

async function endClass() {
  ++generation;
  await post('/api/end');
  await hangUp();
  home('You ended the class.');
}

async function leave() {
  ++generation;
  await hangUp();
  await post('/api/leave');
  home('You left the class.');
}

// ---- Drawing ----

const tiles = new Map(); // `${identity}|${source}` -> figure
const elements = new WeakMap(); // track -> its <video> or <audio>

function media(track) {
  let el = elements.get(track);
  if (!el) {
    el = track.attach();
    if (track.kind === 'video') el.muted = true;
    elements.set(track, el);
  }
  return el;
}

/** One participant's camera (or screen share), with their microphone when they are not you. */
function tile(participant, label, source = 'camera', withAudio = true) {
  const key = `${participant?.identity ?? '?'}|${source}`;
  let figure = tiles.get(key);
  if (!figure) {
    figure = document.createElement('figure');
    figure.dataset.source = source;
    tiles.set(key, figure);
  }
  if (participant) figure.dataset.identity = participant.identity;
  const video = participant?.getPublication(source);
  const mic = participant?.getPublication('microphone');
  const children = [];
  if (video?.track && !video.muted) children.push(media(video.track));
  else children.push(Object.assign(document.createElement('div'), { className: 'no-video' }));
  // You do not hear yourself.
  if (withAudio && participant && !participant.isLocal && mic?.track) children.push(media(mic.track));
  const caption = document.createElement('figcaption');
  // Your own microphone tells whether the server muted it.
  const mutedByServer = participant?.isLocal && mic?.mutedByServer;
  caption.textContent =
    label +
    (mutedByServer ? ' (muted by the teacher)' : mic?.muted ? ' (muted)' : '') +
    // purpleUMe blurs or blacks out flagged video by itself; these are only the words.
    (video?.moderation === 'flagged' ? (participant.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation') : '');
  children.push(caption);
  figure.replaceChildren(...children);
  return figure;
}

function button(text, onclick, disabled = false) {
  return Object.assign(document.createElement('button'), { textContent: text, onclick, disabled });
}

function render() {
  if (!state.role) return;
  const { room, role, phase } = state;
  const me = room?.localParticipant;
  const others = room ? [...room.remoteParticipants.values()] : [];
  const teacher = room?.remoteParticipants.get(TEACHER);
  const sharing = Boolean(me?.getPublication('screen'));
  const mic = me?.getPublication('microphone');
  const canSpeak = me?.permissions.canPublish ?? false;

  let status = 'Not connected.';
  if (phase === 'connecting') status = 'Connecting...';
  else if (phase === 'live' && room?.state === 'reconnecting') status = 'Reconnecting...';
  else if (phase === 'live' && role === 'teacher') status = `Live. ${others.length} student${others.length === 1 ? '' : 's'} in class.`;
  else if (phase === 'live') status = teacher ? `In class as ${state.name}.` : 'Waiting for the teacher...';
  $('status').textContent = status;
  if (!mic?.mutedByServer && $('note').textContent === MUTED_BY_TEACHER) note('');

  const controls = [];
  if (phase === 'live' && role === 'teacher') controls.push(button(sharing ? 'Stop sharing' : 'Share screen', () => void shareScreen(!sharing)));
  if (phase === 'live' && role === 'student' && !canSpeak) controls.push(button(state.hand ? 'Lower hand' : 'Raise hand', () => void raiseHand(!state.hand)));
  if (phase === 'live' && canSpeak) {
    controls.push(button(mic?.mutedByServer ? 'Muted by the teacher' : mic?.muted ? 'Unmute' : 'Mute', () => void toggleMic(), mic?.mutedByServer));
  }
  if (phase === 'stopped') controls.push(button('Join again', () => void join('')));
  controls.push(role === 'teacher' ? button('End class', () => void endClass()) : button('Leave', () => void leave()));
  // Some browsers do not play sound until the user clicks something.
  if (room?.playbackBlockedElements.length) controls.push(button('Play sound', () => void room.resumePlayback().then(render)));
  $('controls').replaceChildren(...controls);

  // Moderation is paused for the account (the Free plan's monthly limit, or a
  // sign-up under review): no video is analysed until it resumes.
  const people = room ? [me, ...others] : [];
  $('paused').hidden = !people.some((p) => ['camera', 'screen'].some((s) => p.getPublication(s)?.moderation === 'paused'));

  const speakers = others.filter((p) => p.identity !== TEACHER && p.publications.size > 0);
  if (role === 'teacher') {
    $('main').replaceChildren(sharing ? tile(me, 'Your screen', 'screen') : tile(me, 'You'));
    $('side').replaceChildren(...(sharing ? [tile(me, 'You')] : []), ...speakers.map((s) => tile(s, s.name ?? 'A student')));
  } else {
    const screen = teacher?.getPublication('screen');
    $('main').replaceChildren(screen ? tile(teacher, "Teacher's screen", 'screen', false) : tile(teacher, 'Teacher'));
    $('side').replaceChildren(
      ...(screen ? [tile(teacher, 'Teacher')] : []),
      ...(canSpeak ? [tile(me, 'You')] : []),
      ...speakers.map((p) => tile(p, p.name ?? 'A student')),
    );
  }

  $('students').hidden = role !== 'teacher';
  if (role === 'teacher') {
    $('nobody').hidden = others.length > 0;
    $('student-list').replaceChildren(
      ...others.map((s) => {
        const li = document.createElement('li');
        li.dataset.identity = s.identity;
        li.append(s.name ?? 'A student');
        if (state.hands.has(s.identity)) li.append(Object.assign(document.createElement('span'), { className: 'hand', textContent: ' raised a hand' }));
        const speaking = s.publications.size > 0 || state.pending.has(s.identity);
        li.append(button(speaking ? 'Stop speaking' : 'Allow to speak', () => void setSpeaking(s, !speaking)));
        return li;
      }),
    );
  }

  const canChat = room?.messagesState === 'open' && me.permissions.canSendMessages;
  $('chat-input').disabled = !canChat;
  $('chat-send').disabled = !canChat;
}

function addLine(who, text) {
  const li = document.createElement('li');
  li.append(Object.assign(document.createElement('b'), { textContent: `${who}: ` }), text);
  $('lines').append(li);
}

function enter(role, fields) {
  Object.assign(state, { role, hands: new Set(), pending: new Set(), ...fields });
  $('home').hidden = true;
  $('class').hidden = false;
  $('lines').replaceChildren();
  $('class-code').hidden = role !== 'teacher';
  if (role === 'teacher') {
    const link = `${location.origin}/?code=${state.code}`;
    $('class-code').querySelector('b').textContent = state.code;
    Object.assign($('class-link'), { href: link, textContent: link });
  }
  void join('');
}

// ---- The forms ----

async function submit(path, body) {
  const res = await post(path, body);
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) note(answer.error ?? `The server answered ${res.status}.`);
  return res.ok ? answer : null;
}

$('join-form').onsubmit = async (event) => {
  event.preventDefault();
  const name = $('name').value.trim();
  if (await submit('/api/join', { code: $('code').value, name })) enter('student', { name });
};
$('teacher-form').onsubmit = async (event) => {
  event.preventDefault();
  const answer = await submit('/api/teacher', { passcode: $('passcode').value });
  if (answer) enter('teacher', { code: answer.code });
};
$('code').oninput = () => { $('code').value = $('code').value.toUpperCase(); };
$('chat-form').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('chat-input').value.trim().slice(0, 500);
  if (!state.room || !text) return;
  try {
    await state.room.sendMessage(text, { topic: 'chat' });
    addLine('You', text);
    $('chat-input').value = '';
  } catch (err) {
    note(`The message was not sent: ${message(err)}`);
  }
};

// A link from the teacher, /?code=K7MQ2D, fills in the code.
$('code').value = (new URLSearchParams(location.search).get('code') ?? '').toUpperCase();

// After a reload, go back into the class the cookie belongs to.
const me = await (await fetch('/api/me')).json().catch(() => ({}));
if (me.role === 'teacher') enter('teacher', { code: me.code });
else if (me.role === 'student') enter('student', { name: me.name });
else home(me.ended ? 'The class has ended.' : '');
