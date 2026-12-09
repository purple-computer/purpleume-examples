import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let poll;

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

function line(list, who, text, customer) {
  const li = document.createElement('li');
  li.className = customer ? 'customer' : '';
  li.textContent = `${who}: ${text}`; // text, never HTML
  list.append(li);
}

async function refresh() {
  let queue;
  try {
    queue = await post('/api/staff/queue', {});
  } catch (err) {
    clearInterval(poll);
    show(err.message);
    return;
  }
  $('calls').replaceChildren(...queue.calls.map((c) => {
    const box = document.createElement('div');
    box.className = 'call';
    const head = document.createElement('p');
    head.textContent = `${c.customer}, waiting ${Math.round(Date.now() / 1000 - c.since)} s: ${c.reason}`;
    const summary = document.createElement('p');
    summary.textContent = c.summary;
    const transcript = document.createElement('ul');
    for (const [who, text] of c.transcript) line(transcript, who, text, who === 'Customer');
    box.append(head, summary, transcript);
    if (c.taken_by) {
      const taken = document.createElement('p');
      taken.textContent = `Taken by ${c.taken_by}`;
      box.append(taken);
    } else {
      const take = document.createElement('button');
      take.textContent = 'Take the call';
      take.disabled = Boolean(room);
      take.onclick = () => takeCall(c.room);
      box.append(take);
    }
    return box;
  }));
}

// The server mints a token for that call's room only when you take it.
async function takeCall(roomName) {
  try {
    const call = await post('/api/staff/take', { room: roomName, name: $('name').value });
    room = await Room.connect(call.token, { messages: true });
    $('live').hidden = false;
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    // The AI agent keeps captioning the customer.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== call.agent || topic !== 'transcript') return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (typeof body.text === 'string') line($('transcript'), body.speaker === call.customer ? 'Customer' : 'AI', body.text, body.speaker === call.customer);
    });
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === call.customer) show('The customer has hung up.');
    });
    room.on('disconnected', ({ reason }) => {
      document.querySelectorAll('audio').forEach((el) => el.remove());
      room = undefined;
      $('live').hidden = true;
      show(`Call ended: ${reason}`);
    });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });
    await room.localParticipant.publishMicrophone();
    show(`In a call with ${call.customer}.`);
    refresh();
  } catch (err) {
    await room?.disconnect();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
}

$('signin').onsubmit = (e) => {
  e.preventDefault();
  clearInterval(poll);
  refresh();
  poll = setInterval(refresh, 3000);
};
$('hangup').onclick = () => room?.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
