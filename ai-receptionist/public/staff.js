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

function cell(text) {
  const td = document.createElement('td');
  td.textContent = text; // text, never HTML
  return td;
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
  $('open').textContent = queue.open.join(', ') || 'no team';
  $('calls').replaceChildren(...queue.calls.slice().reverse().map((c) => {
    const tr = document.createElement('tr');
    const action = document.createElement('td');
    if (c.picked_by) action.textContent = `picked up by ${c.picked_by}`;
    else {
      const b = document.createElement('button');
      b.textContent = 'Pick up';
      b.disabled = Boolean(room);
      b.onclick = () => pickUp(c.id);
      action.append(b);
    }
    tr.append(cell(c.team), cell(c.caller), cell(c.reason), cell(`${Math.round(Date.now() / 1000 - c.since)} s`), action);
    return tr;
  }));
  $('messages').replaceChildren(...queue.messages.map((m) => {
    const li = document.createElement('li');
    li.textContent = `${new Date(m.since * 1000).toLocaleTimeString()} ${m.caller}: ${m.text}`;
    return li;
  }));
}

// The server mints a token for this call's room only after you pick it up.
async function pickUp(id) {
  try {
    const call = await post('/api/staff/pickup', { id, name: $('name').value });
    room = await Room.connect(call.token);
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
    room.on('participantLeft', ({ participant }) => {
      if (participant.identity === call.caller) show('The caller has hung up.');
    });
    room.on('disconnected', ({ reason }) => {
      document.querySelectorAll('audio').forEach((el) => el.remove());
      room = undefined;
      $('hangup').hidden = true;
      show(`Call ended: ${reason}`);
      refresh();
    });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });
    await room.localParticipant.publishMicrophone();
    $('hangup').hidden = false;
    show(`In a call with ${call.caller}.`);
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
$('hangup').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
