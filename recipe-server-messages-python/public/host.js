const $ = (id) => document.getElementById(id);
const show = (text) => { $('status').textContent = text; };
let passcode = '';
let room = '';
let timer;

// The passcode goes in a header, never in the URL. A custom header also means
// another site cannot make this browser send notices.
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

// Who is in the room, for the "Send to" list.
async function refresh() {
  try {
    const { participants } = await call(`/api/rooms/${encodeURIComponent(room)}/participants`);
    const select = $('send').to;
    const chosen = select.value;
    const options = participants.map((p) => new Option(`${p.name || p.identity} (${p.identity})`, p.identity));
    select.replaceChildren(new Option('Everyone', ''), ...options);
    select.value = participants.some((p) => p.identity === chosen) ? chosen : '';
    $('send').hidden = false;
    if (!participants.length) show(`Nobody is in ${room} right now.`);
  } catch (err) {
    show(String(err.message || err));
  }
}

$('open').onsubmit = (e) => {
  e.preventDefault();
  ({ passcode, room } = Object.fromEntries(new FormData(e.target)));
  show('');
  clearInterval(timer);
  refresh();
  timer = setInterval(refresh, 5000);
};

$('send').onsubmit = async (e) => {
  e.preventDefault();
  const { text, to } = Object.fromEntries(new FormData(e.target));
  try {
    await call(`/api/rooms/${encodeURIComponent(room)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text, to: to ? [to] : [] }),
    });
    show(`Sent to ${to || 'everyone'}.`);
    e.target.text.value = '';
  } catch (err) {
    show(String(err.message || err));
  }
};
