const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
let passcode = '';
let timer;

// The passcode goes in a header, never in the URL. A custom header also means
// another site cannot make this browser press the buttons.
async function call(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { authorization: `Bearer ${passcode}` } });
  if (res.status === 204) return null;
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

const cell = (text) => { const td = document.createElement('td'); td.textContent = text; return td; };
const button = (label, onclick) => { const b = document.createElement('button'); b.textContent = label; b.onclick = onclick; return b; };

async function refresh() {
  try {
    const { rooms } = await call('/api/rooms');
    show(rooms.length ? `${rooms.length} open` : 'No room is open right now. A room opens when someone joins it.');
    document.querySelector('table').hidden = rooms.length === 0;
    $('rooms').replaceChildren(...rooms.map((r) => {
      const tr = document.createElement('tr');
      const actions = document.createElement('td');
      actions.append(
        button('Who is in it', () => detail(r.name)), ' ',
        button('Close', () => close(r.name, r.participantCount)),
      );
      tr.append(cell(r.name), cell(r.participantCount), cell(new Date(r.createdAt).toLocaleString()), cell(r.moderated ? 'yes' : 'no'), actions);
      return tr;
    }));
  } catch (err) {
    show(String(err.message || err));
  }
}

async function detail(name) {
  try {
    const room = await call(`/api/rooms/${encodeURIComponent(name)}`);
    $('detail-name').textContent = room.name;
    $('people').replaceChildren(...room.participants.map((p) => {
      const li = document.createElement('li');
      li.textContent = `${p.name || p.identity} (${p.identity}), since ${new Date(p.joinedAt).toLocaleTimeString()}`;
      return li;
    }));
    $('detail').hidden = false;
  } catch (err) {
    show(String(err.message || err));
  }
}

async function close(name, count) {
  // Closing disconnects everyone in the room at once.
  if (!confirm(`Close ${name}? Everyone in it (${count}) is disconnected.`)) return;
  try {
    await call(`/api/rooms/${encodeURIComponent(name)}/close`, { method: 'POST' });
    show(`${name} was closed.`);
    $('detail').hidden = true;
  } catch (err) {
    show(String(err.message || err));
  }
  refresh();
}

$('open').onsubmit = (e) => {
  e.preventDefault();
  passcode = new FormData(e.target).get('passcode');
  clearInterval(timer);
  refresh();
  timer = setInterval(refresh, 10000);
};
