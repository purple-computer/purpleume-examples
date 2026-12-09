// The teacher's view: camera, screen share, the students, who may speak, chat, end.
import {
  $,
  ConnectQueue,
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

const SPENDING_LIMIT_NOTE =
  'The class was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.';

export function startTeacher(code, onEnded) {
  /** connecting, live or stopped */
  let phase = 'connecting';
  let note = '';
  let room = null;
  const hands = new Set();
  // Students the teacher has just allowed, until their page has joined again and published.
  const pending = new Set();
  // Every join and the end of the class get a new number.
  let generation = 0;
  const queue = new ConnectQueue();

  const link = `${location.origin}/?code=${code}`;
  $('class-code').textContent = code;
  $('class-link').textContent = link;
  $('class-link').href = link;
  $('code-line').hidden = false;
  $('students').hidden = false;
  setUpChat(sendChat);

  function draw() {
    const me = room?.localParticipant;
    const sharing = Boolean(me?.getPublication('screen'));
    const micMuted = me?.getPublication('microphone')?.muted ?? false;
    const students = room ? [...room.remoteParticipants.values()] : [];
    let status = '';
    if (phase === 'connecting') status = 'Connecting...';
    else if (phase === 'live') status = room?.state === 'reconnecting' ? 'Reconnecting...' : `Live. ${students.length} student${students.length === 1 ? '' : 's'} in class.`;
    else status = 'Not connected.';
    $('status').textContent = [status, note].filter(Boolean).join(' ');

    drawControls([
      phase === 'live' && !sharing && ['Share screen', shareScreen],
      phase === 'live' && sharing && ['Stop sharing', stopSharing],
      phase === 'live' && [micMuted ? 'Unmute' : 'Mute', toggleMic],
      phase === 'stopped' && ['Join again', join],
      ['End class', endClass],
      // Some browsers do not play sound until the user clicks something.
      room && room.playbackBlockedElements.length > 0 && ['Play sound', () => room.resumePlayback().then(draw)],
    ]);
    $('paused').hidden = !moderationPaused(room);

    drawTiles($('main'), [sharing ? { key: 'me-screen', participant: me, label: 'Your screen', source: 'screen' } : { key: 'me', participant: me, label: 'You' }]);
    const speakers = students.filter((s) => s.publications.size > 0);
    drawTiles($('side'), [
      ...(sharing ? [{ key: 'me', participant: me, label: 'You' }] : []),
      ...speakers.map((s) => ({ key: s.identity, participant: s, label: s.name ?? 'A student' })),
    ]);

    $('no-students').hidden = students.length > 0;
    $('student-list').replaceChildren(
      ...students.map((s) => {
        const li = document.createElement('li');
        li.dataset.identity = s.identity;
        li.append(s.name ?? 'A student');
        if (hands.has(s.identity)) {
          const hand = document.createElement('span');
          hand.className = 'hand';
          hand.textContent = ' raised a hand';
          li.append(hand);
        }
        const speaking = s.publications.size > 0 || pending.has(s.identity);
        const b = document.createElement('button');
        b.textContent = speaking ? 'Stop speaking' : 'Allow to speak';
        b.onclick = () => void setSpeaking(s, !speaking);
        li.append(b);
        return li;
      }),
    );
    chatCanSend(room);
  }

  async function join() {
    const gen = ++generation;
    phase = 'connecting';
    note = '';
    draw();
    let r;
    try {
      r = await queue.connect({ messages: true }, () => gen === generation);
    } catch (err) {
      if (gen !== generation) return;
      phase = 'stopped';
      note = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
      return draw();
    }
    // Left again already: a newer join or the end of the class came first.
    if (!r) return;
    room = r;
    window.room = r; // for the browser console
    // Before the redraws, so that they see the change.
    r.on('participantLeft', ({ participant }) => {
      hands.delete(participant.identity);
      pending.delete(participant.identity);
    });
    r.on('trackPublished', ({ participant }) => pending.delete(participant.identity));
    for (const event of REFRESH_ON) r.on(event, draw);
    r.on('message', ({ payload, topic, from, participant }) => {
      if (!from) return;
      if (topic === 'chat') addLine(participant?.name ?? 'A student', payload, false);
      if (topic === 'hand') {
        let raised = false;
        try {
          raised = JSON.parse(payload).raised === true;
        } catch {
          // Not ours: ignore it.
        }
        if (raised) hands.add(from.identity);
        else hands.delete(from.identity);
        draw();
      }
    });
    r.on('disconnected', ({ reason, error }) => {
      if (gen !== generation) return;
      room = null;
      phase = 'stopped';
      if (spendingLimit(error)) note = SPENDING_LIMIT_NOTE;
      else note = reason === 'replaced' ? 'You opened the class in another window.' : `Disconnected: ${reason}.`;
      draw();
    });
    phase = 'live';
    draw();
    try {
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === generation) note = `Camera or microphone: ${message(err)}`;
    }
    draw();
  }

  async function shareScreen() {
    if (!room) return;
    try {
      // From the click handler: browsers open the picker only for a user action.
      await room.localParticipant.publishScreen({ contentHint: 'detail' });
    } catch (err) {
      note = `Screen share: ${message(err)}`;
    }
    draw();
  }

  async function stopSharing() {
    await room?.localParticipant.unpublish('screen');
    draw();
  }

  async function toggleMic() {
    const why = room ? await toggleMicrophone(room) : '';
    if (why) note = why;
    draw();
  }

  async function setSpeaking(student, allowed) {
    const res = await post('/api/speak', { identity: student.identity, allowed });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      note = data.error ?? `The server answered ${res.status}.`;
      return draw();
    }
    hands.delete(student.identity);
    if (allowed) pending.add(student.identity);
    else pending.delete(student.identity);
    note = data.delivered ? '' : `${student.name ?? 'The student'} did not get the message. Try again in a moment.`;
    draw();
  }

  async function endClass() {
    ++generation;
    const r = room;
    room = null;
    await post('/api/end');
    if (r) await r.disconnect();
    onEnded('You ended the class.');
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
  void join();
}
