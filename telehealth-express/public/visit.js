// The patient's page: check camera, microphone and network, wait, and join
// when the clinician lets them in.
import { measureRtt } from '/rtc.js';
import { message, startCall } from '/call.js';

const $ = (id) => document.getElementById(id);
const note = (text) => void ($('note').textContent = text);
let events = null;
let room = null;
let preview = null;

function show(section) {
  for (const id of ['check', 'waiting']) $(id).hidden = id !== section;
}

// With getToken, the SDK fetches a new token itself when it reconnects. The
// server gives one only while the visit is admitted.
async function getToken() {
  const res = await fetch('/api/visit/token', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

/** The waiting room is an open event stream. The token comes down it when the clinician admits. */
function wait() {
  show('waiting');
  note('');
  events = new EventSource('/api/visit/events');
  events.addEventListener('admitted', async (e) => {
    if (room) return;
    show(null);
    note('The clinician let you in. Connecting...');
    preview?.getTracks().forEach((t) => t.stop());
    try {
      room = await startCall(JSON.parse(e.data).token, {
        getToken,
        other: 'the clinician',
        onEnded: (reason) => {
          room = null;
          if (reason === 'room_closed') return finished();
          if (reason !== 'client_initiated') note(`The call ended (${reason}). Reload the page to go back to the waiting room.`);
        },
      });
      note('');
    } catch (err) {
      room = null;
      note(`Could not join: ${message(err)}`);
    }
  });
  events.addEventListener('ended', finished);
  // EventSource reconnects by itself; the server then sends the state again.
  events.onerror = () => { if (!room) note('Connection to the clinic lost. Trying again...'); };
  events.addEventListener('waiting', () => note(''));
}

function finished() {
  events?.close();
  events = null;
  show(null);
  note('The visit has ended. You can close this page.');
}

$('ready').onclick = () => wait();
$('leave-waiting').onclick = () => {
  events?.close();
  events = null;
  show('check');
  note('You left the waiting room.');
};
$('leave').onclick = async () => {
  await room?.disconnect();
  note('You left the visit. Reload the page to go back to the waiting room.');
};

const res = await fetch('/api/visit');
if (!res.ok) {
  note('Open the link your clinic sent you.');
} else {
  const visit = await res.json();
  if (visit.state === 'finished') {
    finished();
  } else {
    $('patient-name').textContent = visit.patientName;
    show('check');
    try {
      preview = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      $('preview').srcObject = preview;
    } catch (err) {
      note(`Allow the camera and microphone for this page: ${err.message}`);
    }
    // Round trip to purpleUMe, without a token and without cost.
    measureRtt('global')
      .then((r) => { $('network').textContent = `Network: ${Math.round(r.rttMs)} ms to the video service${r.rttMs > 250 ? '. That is slow; video may stutter.' : '.'}`; })
      .catch(() => { $('network').textContent = 'Network: could not reach the video service. Check your connection.'; });
  }
}
