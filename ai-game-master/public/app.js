import { Room, PurpleumeError } from '@purpleume/rtc';

const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };

let room;
let session; // { table, identity, agent } of this player, decided by the server
const names = new Map(); // identity -> name, from the tokens of the others

async function post(body) {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

// Without a code the server opens a table and sends a game master to it.
async function sitDown() {
  session = await post({ name: $('name').value, table: $('table').value.trim() });
  return session.token;
}

// When the SDK has to reconnect: a new token for the same seat.
async function getToken() {
  return (await post({ table: session.table, identity: session.identity })).token;
}

function showPlayers() {
  const players = [$('name').value.trim(), ...[...names.entries()].filter(([id]) => id !== session.agent).map(([, n]) => n)];
  $('players').textContent = players.join(', ');
}

const lines = new Map(); // segment -> <li>, so a growing story replaces its line
function showTranscript({ text, segment, speaker }) {
  let line = lines.get(segment);
  if (!line) {
    line = document.createElement('li');
    lines.set(segment, line);
    $('transcript').append(line);
  }
  const who = speaker === undefined ? 'Game master' : speaker === session.identity ? 'You' : names.get(speaker) ?? speaker;
  line.className = speaker === undefined ? 'agent' : 'you';
  line.textContent = `${who}: ${text}`; // text, never HTML
}

function showRoll({ player, reason, sides, rolls, total }) {
  const item = document.createElement('li');
  const big = document.createElement('b');
  big.textContent = String(total);
  item.append(big, ` ${player || 'Someone'}, ${reason}: ${rolls.length}d${sides} (${rolls.join(' + ')})`);
  $('rolls').prepend(item);
}

function reset() {
  document.querySelectorAll('audio').forEach((el) => el.remove());
  $('join').disabled = false;
  $('leave').hidden = true;
  $('unmute').hidden = true;
  $('agent').textContent = 'not in the room';
}

$('start').onsubmit = async (e) => {
  e.preventDefault();
  $('join').disabled = true;
  show('Finding the table...');
  try {
    room = await Room.connect(await sitDown(), { getToken, messages: true });
    $('leave').hidden = false;
    $('code').textContent = session.table;
    show('At the table. Say what your character does.');
    for (const p of room.remoteParticipants.values()) names.set(p.identity, p.name ?? p.identity);
    showPlayers();

    room.on('participantJoined', ({ participant }) => { names.set(participant.identity, participant.name ?? participant.identity); showPlayers(); });
    room.on('participantLeft', ({ participant }) => {
      names.delete(participant.identity);
      showPlayers();
      if (participant.identity === session.agent) $('agent').textContent = 'not in the room';
    });
    // The game master's voice and the other players arrive like any microphone.
    room.on('trackSubscribed', ({ track }) => document.body.append(track.attach()));
    room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));

    // Players cannot send messages, and the page trusts only the game master.
    room.on('message', ({ payload, topic, from }) => {
      if (from?.identity !== session.agent) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (topic === 'agent.state' && typeof body.state === 'string') $('agent').textContent = body.state;
      if (topic === 'transcript' && typeof body.text === 'string') showTranscript(body);
      if (topic === 'game.roll' && Array.isArray(body.rolls)) showRoll(body);
    });

    room.on('reconnecting', () => show('Reconnecting...'));
    room.on('reconnected', () => show('At the table.'));
    room.on('disconnected', ({ reason }) => { reset(); show(`Left the table: ${reason}`); });
    room.on('playbackBlocked', () => { $('unmute').hidden = false; });

    await room.localParticipant.publishMicrophone();
  } catch (err) {
    await room?.disconnect();
    reset();
    show(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
  }
};

$('leave').onclick = () => room.disconnect();
$('unmute').onclick = async () => {
  await room.resumePlayback();
  $('unmute').hidden = room.playbackBlockedElements.length === 0;
};
