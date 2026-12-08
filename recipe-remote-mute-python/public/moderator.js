const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
let passcode = '';
let room = '';
let timer;

// The passcode goes in a header, never in the URL. A custom header also means
// another site cannot make this browser press the buttons.
async function call(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { authorization: `Bearer ${passcode}`, 'content-type': 'application/json' },
  });
  if (res.status === 204) return null;
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function refresh() {
  try {
    const { participants } = await call(`/api/rooms/${encodeURIComponent(room)}/participants`);
    show(participants.length ? `${participants.length} in ${room}` : `Nobody is in ${room} right now.`);
    $('tracks').replaceChildren(...participants.flatMap((p) => p.tracks.map((t) => row(p, t))));
    document.querySelector('table').hidden = participants.length === 0;
  } catch (err) {
    show(String(err.message || err));
  }
}

function row(p, t) {
  const tr = document.createElement('tr');
  for (const text of [p.name || '', p.identity, t.source, t.muted ? 'muted' : 'on']) {
    const td = document.createElement('td');
    td.textContent = text;
    tr.append(td);
  }
  const td = document.createElement('td');
  const b = document.createElement('button');
  // The participant cannot lift a mute from here, so the console offers Unmute.
  b.textContent = t.muted ? 'Unmute' : 'Mute';
  b.onclick = async () => {
    b.disabled = true;
    try {
      await call(`/api/rooms/${encodeURIComponent(room)}/mute`, {
        method: 'POST',
        body: JSON.stringify({ identity: p.identity, source: t.source, muted: !t.muted }),
      });
    } catch (err) {
      show(String(err.message || err));
    }
    refresh();
  };
  td.append(b);
  tr.append(td);
  return tr;
}

$('open').onsubmit = (e) => {
  e.preventDefault();
  ({ passcode, room } = Object.fromEntries(new FormData(e.target)));
  clearInterval(timer);
  refresh();
  timer = setInterval(refresh, 3000);
};
