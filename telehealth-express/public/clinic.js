// The clinician's page: create visits, see who is waiting (an event stream),
// admit, hold the visit, end it.
import { message, startCall } from '/call.js';

const $ = (id) => document.getElementById(id);
const note = (text) => void ($('note').textContent = text);
const json = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
let events = null;
let room = null;
let current = null; // the visit id of the call
let list = [];

const time = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const STATES = { scheduled: 'not here yet', waiting: 'waiting', admitted: 'in the visit', finished: 'finished' };

function draw() {
  $('visits').replaceChildren(
    ...list.map((v) => {
      const tr = document.createElement('tr');
      tr.dataset.id = v.id;
      const state = STATES[v.state] + (v.state === 'admitted' && v.patientLeftAt ? ', the patient left' : '');
      for (const text of [v.patientName, state, time(v.startedAt), time(v.finishedAt)]) tr.append(Object.assign(document.createElement('td'), { textContent: text }));
      const td = document.createElement('td');
      if (v.state === 'waiting') td.append(button('Admit', () => admit(v), room !== null));
      if (v.state === 'admitted' && current !== v.id) td.append(button('Rejoin', () => rejoin(v), room !== null));
      tr.append(td);
      return tr;
    }),
  );
}

function button(text, onclick, disabled) {
  return Object.assign(document.createElement('button'), { textContent: text, onclick, disabled });
}

/** The lobby as an event stream: every change sends the whole list. */
function listen() {
  events = new EventSource('/api/clinic/events');
  events.addEventListener('visits', (e) => {
    list = JSON.parse(e.data);
    draw();
  });
}

async function join(visit, token) {
  current = visit.id;
  const getToken = async () => {
    const res = await fetch(`/api/clinic/visits/${visit.id}/token`, json('POST'));
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body.token;
  };
  try {
    room = await startCall(token ?? (await getToken()), {
      getToken,
      other: visit.patientName,
      onEnded: (reason) => {
        room = null;
        current = null;
        if (reason !== 'client_initiated' && reason !== 'room_closed') note(`The call ended (${reason}).`);
        draw();
      },
    });
  } catch (err) {
    room = null;
    current = null;
    note(`Could not join: ${message(err)}`);
  }
  draw();
}

async function admit(visit) {
  const res = await fetch(`/api/clinic/visits/${visit.id}/admit`, json('POST'));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return note(body.error ?? `The server answered ${res.status}.`);
  note('');
  await join(visit, body.token);
}

const rejoin = (visit) => join(visit, null);

$('end').onclick = async () => {
  const id = current;
  // The server closes the room, which disconnects both sides.
  await fetch(`/api/clinic/visits/${id}/end`, json('POST'));
  await room?.disconnect();
  note('The visit has ended.');
};

$('new-visit').onsubmit = async (event) => {
  event.preventDefault();
  const res = await fetch('/api/clinic/visits', json('POST', { patientName: $('patient-name').value }));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return note(body.error ?? `The server answered ${res.status}.`);
  $('new-link').hidden = false;
  $('new-link').querySelector('.link').textContent = body.link;
  $('patient-name').value = '';
};

function signedIn(yes) {
  $('sign-in').hidden = yes;
  $('lobby').hidden = !yes;
  if (yes && !events) listen();
  if (!yes) {
    events?.close();
    events = null;
  }
}

$('sign-in').onsubmit = async (event) => {
  event.preventDefault();
  const res = await fetch('/api/clinic/session', json('POST', { passcode: $('passcode').value }));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return note(body.error ?? `The server answered ${res.status}.`);
  note('');
  signedIn(true);
};
$('sign-out').onclick = async () => {
  await fetch('/api/clinic/session', { method: 'DELETE' });
  signedIn(false);
};

const session = await (await fetch('/api/clinic/session')).json().catch(() => ({}));
if (session.error) note(session.error);
signedIn(session.signedIn === true);
