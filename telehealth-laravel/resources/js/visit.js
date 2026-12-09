// The patient's page: check camera, microphone and network, wait, and join
// when the clinician lets them in.
import { measureRtt } from '@purpleume/rtc';
import { message, startCall } from './call.js';

const $ = (id) => document.getElementById(id);
const note = (text) => void ($('note').textContent = text);
let waiting = null;
let room = null;
let preview = null;

function show(section) {
    for (const id of ['check', 'waiting']) $(id).hidden = id !== section;
}

async function post(path) {
    const res = await fetch(path, { method: 'POST', headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body;
}

// With getToken, the SDK fetches a new token itself when it reconnects. The
// server gives one only while the visit is admitted.
const getToken = async () => (await post('/api/visit/token')).token;

/**
 * The waiting room: the page tells the server every two seconds that the
 * patient is still here. The answer says when the clinician has let them in;
 * only then does the server give a token.
 */
function wait() {
    show('waiting');
    note('');
    const tick = async () => {
        try {
            const { state } = await post('/api/visit/wait');
            if (state === 'admitted') return void enter();
            if (state === 'finished') return finished();
            note('');
        } catch {
            note('Connection to the clinic lost. Trying again...');
        }
    };
    void tick();
    waiting = setInterval(tick, 2000);
}

function stopWaiting() {
    clearInterval(waiting);
    waiting = null;
}

async function enter() {
    if (room) return;
    stopWaiting();
    show(null);
    note('The clinician let you in. Connecting...');
    preview?.getTracks().forEach((t) => t.stop());
    try {
        room = await startCall(await getToken(), {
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
}

function finished() {
    stopWaiting();
    show(null);
    note('The visit has ended. You can close this page.');
}

$('ready').onclick = () => wait();
$('leave-waiting').onclick = async () => {
    stopWaiting();
    await post('/api/visit/leave').catch(() => {});
    show('check');
    note('You left the waiting room.');
};
$('leave').onclick = async () => {
    await room?.disconnect();
    note('You left the visit. Reload the page to go back to the waiting room.');
};
// Closing the page leaves the waiting room at once.
window.addEventListener('pagehide', () => {
    if (waiting) navigator.sendBeacon('/api/visit/leave');
});

const res = await fetch('/api/visit', { headers: { accept: 'application/json' } });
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
            .then((r) => {
                $('network').textContent = `Network: ${Math.round(r.rttMs)} ms to the video service${r.rttMs > 250 ? '. That is slow; video may stutter.' : '.'}`;
            })
            .catch(() => {
                $('network').textContent = 'Network: could not reach the video service. Check your connection.';
            });
    }
}
