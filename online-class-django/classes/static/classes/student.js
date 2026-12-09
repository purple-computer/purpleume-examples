// A student's view: the teacher large, raise a hand, chat, and joining again
// when the teacher lets them speak or stops them.
import {
  $,
  ConnectQueue,
  MUTED_BY_TEACHER,
  REFRESH_ON,
  addLine,
  chatCanSend,
  drawControls,
  drawTiles,
  message,
  moderationPaused,
  post,
  sendMessage,
  setUpChat,
  spendingLimit,
  toggleMicrophone,
} from './media.js';

const TEACHER = 'teacher';
const SPENDING_LIMIT_NOTE = 'The class is not available right now: this site reached its monthly spending limit. Try again later.';

function speakNote(payload) {
  try {
    return JSON.parse(payload).allowed === true ? 'The teacher let you speak.' : 'The teacher stopped you speaking.';
  } catch {
    return '';
  }
}

export function startStudent(name, onLeft) {
  /** connecting, in-class or stopped */
  let phase = 'connecting';
  let note = '';
  let room = null;
  let hand = false;
  // Every join and leave gets a new number. Work started for an older number
  // stops as soon as it notices.
  let generation = 0;
  const queue = new ConnectQueue();
  setUpChat(sendChat);

  function draw() {
    const teacher = room?.remoteParticipants.get(TEACHER);
    const me = room?.localParticipant;
    const canSpeak = me?.permissions.canPublish ?? false;
    const micMuted = me?.getPublication('microphone')?.muted ?? false;
    // The teacher pressed Stop speaking: the server muted the microphone, and
    // the page is about to join again without the right to publish.
    const mutedByTeacher = me?.getPublication('microphone')?.mutedByServer ?? false;
    if (!mutedByTeacher && note === MUTED_BY_TEACHER) note = '';

    let status = '';
    if (phase === 'connecting') status = 'Connecting...';
    else if (phase === 'in-class') status = room?.state === 'reconnecting' ? 'Reconnecting...' : teacher ? `In class as ${name}.` : 'Waiting for the teacher...';
    else status = 'Not connected.';
    $('status').textContent = [status, note].filter(Boolean).join(' ');

    drawControls([
      phase === 'in-class' && !canSpeak && [hand ? 'Lower hand' : 'Raise hand', () => raiseHand(!hand)],
      phase === 'in-class' && canSpeak && [mutedByTeacher ? 'Muted by the teacher' : micMuted ? 'Unmute' : 'Mute', toggleMic, { disabled: mutedByTeacher }],
      phase === 'stopped' && ['Join again', () => join('')],
      ['Leave', leave],
      // Some browsers do not play sound until the user clicks something.
      room && room.playbackBlockedElements.length > 0 && ['Play sound', () => room.resumePlayback().then(draw)],
    ]);
    $('paused').hidden = !moderationPaused(room);

    const screen = teacher?.getPublication('screen');
    drawTiles($('main'), room ? [screen ? { key: 't-screen', participant: teacher, label: "Teacher's screen", source: 'screen', withAudio: false } : { key: 't', participant: teacher, label: 'Teacher' }] : []);
    const others = room ? [...room.remoteParticipants.values()].filter((p) => p.identity !== TEACHER && p.publications.size > 0) : [];
    drawTiles($('side'), [
      ...(screen ? [{ key: 't', participant: teacher, label: 'Teacher' }] : []),
      ...(canSpeak ? [{ key: 'me', participant: me, label: 'You' }] : []),
      ...others.map((p) => ({ key: p.identity, participant: p, label: p.name ?? 'A student' })),
    ]);
    chatCanSend(room);
  }

  async function hangUp() {
    const r = room;
    room = null;
    if (r) await r.disconnect();
  }

  /**
   * Joins the class with a new token. The token says whether this student may
   * publish: to start or stop speaking, the page joins again.
   */
  async function join(why) {
    const gen = ++generation;
    await hangUp();
    phase = 'connecting';
    note = why;
    draw();

    let r;
    try {
      r = await queue.connect({ messages: true }, () => gen === generation);
    } catch (err) {
      if (gen !== generation) return;
      phase = 'stopped';
      const text = message(err);
      if (spendingLimit(err)) note = SPENDING_LIMIT_NOTE;
      else if (text.includes('has ended')) return onLeft('The class has ended.');
      else note = `Could not connect: ${text}`;
      return draw();
    }
    // Left again already: a newer join or a leave came first.
    if (!r) return;
    room = r;
    window.room = r; // for the browser console
    hand = false;

    for (const event of REFRESH_ON) r.on(event, draw);
    r.on('message', ({ payload, topic, from, participant }) => {
      if (topic === 'speak') {
        // Only the server may say this; it sends without `from`. The token is
        // what really decides: a page that joins again without permission gets
        // a token without the publish grant.
        if (!from) void join(speakNote(payload));
        return;
      }
      if (topic === 'chat' && from) addLine(from.identity === TEACHER ? 'Teacher' : (participant?.name ?? 'A student'), payload, false);
    });
    let messagesWereOpen = r.messagesState === 'open';
    r.on('messagesState', ({ state }) => {
      // Messages that arrive while they reconnect are lost. Ask the server
      // whether the teacher changed anything meanwhile.
      if (state === 'open' && messagesWereOpen) void checkPermission(gen);
      if (state === 'open') messagesWereOpen = true;
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation) return;
      room = null;
      if (reason === 'room_closed') return onLeft('The class has ended.');
      phase = 'stopped';
      if (spendingLimit(error)) note = SPENDING_LIMIT_NOTE;
      else if (reason === 'kicked') note = 'You were removed from the class.';
      else if (reason === 'replaced') note = 'You opened the class in another window.';
      else note = `Disconnected: ${reason}.`;
      draw();
    });

    phase = 'in-class';
    draw();
    if (r.localParticipant.permissions.canPublish) {
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        if (gen === generation) note = `Camera or microphone: ${message(err)}`;
      }
      draw();
    }
  }

  async function checkPermission(gen) {
    const res = await fetch('/api/me');
    if (gen !== generation || !res.ok) return;
    const { role, allowed } = await res.json();
    if (role !== 'student') return;
    const canPublish = room?.localParticipant.permissions.canPublish ?? false;
    if (allowed !== canPublish) void join(speakNote(JSON.stringify({ allowed })));
  }

  async function raiseHand(raised) {
    if (!room) return;
    try {
      await sendMessage(room, JSON.stringify({ raised }), { topic: 'hand', to: TEACHER });
      hand = raised;
    } catch (err) {
      note = `The teacher did not get it: ${message(err)}`;
    }
    draw();
  }

  async function toggleMic() {
    const why = room ? await toggleMicrophone(room) : '';
    if (why) note = why;
    draw();
  }

  async function leave() {
    ++generation;
    await hangUp();
    await post('/api/leave');
    onLeft('You left the class.');
  }

  async function sendChat(text) {
    if (!room) return;
    try {
      await sendMessage(room, text, { topic: 'chat' });
      addLine('You', text, true);
    } catch (err) {
      note = `The message was not sent: ${message(err)}`;
      draw();
    }
  }

  addEventListener('pagehide', () => void room?.disconnect());
  void join('');
}
