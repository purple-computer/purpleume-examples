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
    $('people').replaceChildren(...participants.map(row));
    document.querySelector('table').hidden = participants.length === 0;
  } catch (err) {
    show(String(err.message || err));
  }
}

function row(p) {
  const tr = document.createElement('tr');
  for (const text of [p.name || '', p.identity, new Date(p.joinedAt).toLocaleTimeString()]) {
    const td = document.createElement('td');
    td.textContent = text;
    tr.append(td);
  }
  const td = document.createElement('td');
  for (const [label, ban] of [['Remove', false], ['Remove and ban', true]]) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = async () => {
      b.disabled = true;
      try {
        await call(`/api/rooms/${encodeURIComponent(room)}/remove`, {
          method: 'POST',
          body: JSON.stringify({ identity: p.identity, ban }),
        });
        show(`${p.identity} was removed${ban ? ' and banned' : ''}.`);
      } catch (err) {
        show(String(err.message || err));
      }
      refresh();
    };
    td.append(b, ' ');
  }
  tr.append(td);
  return tr;
}

$('open').onsubmit = (e) => {
  e.preventDefault();
  ({ passcode, room } = Object.fromEntries(new FormData(e.target)));
  clearInterval(timer);
  refresh();
  timer = setInterval(refresh, 5000);
};
