// The clinician's page: create visits, see who is waiting (asked every two
// seconds), admit, hold the visit, end it.
import { message, startCall } from './call.js';

const $ = (id) => document.getElementById(id);
const note = (text) => void ($('note').textContent = text);
let room = null;
let current = null; // the visit id of the call
let list = [];
let polling = null;

const time = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const STATES = { scheduled: 'not here yet', waiting: 'waiting', admitted: 'in the visit', finished: 'finished' };

async function api(method, path, body) {
    const res = await fetch(path, {
        method,
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? data.message ?? `The server answered ${res.status}.`);
    return data;
}

function draw() {
    $('visits').replaceChildren(
        ...list.map((v) => {
            const tr = document.createElement('tr');
            tr.dataset.id = v.id;
            for (const text of [v.patientName, STATES[v.state], time(v.startedAt), time(v.finishedAt)]) {
                tr.append(Object.assign(document.createElement('td'), { textContent: text }));
            }
            const td = document.createElement('td');
            if (v.state === 'waiting') td.append(button('Admit', () => admit(v), room !== null));
            if (v.state === 'admitted' && current !== v.id) td.append(button('Rejoin', () => join(v, null), room !== null));
            tr.append(td);
            return tr;
        }),
    );
}

function button(text, onclick, disabled) {
    return Object.assign(document.createElement('button'), { type: 'button', textContent: text, onclick, disabled });
}

/** The lobby: the whole list every two seconds. */
async function refresh() {
    try {
        list = (await api('GET', '/api/clinic/visits')).visits;
        draw();
    } catch (err) {
        note(`Could not load the visits: ${err.message}`);
    }
}

async function join(visit, token) {
    current = visit.id;
    const getToken = async () => (await api('POST', `/api/clinic/visits/${visit.id}/token`)).token;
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
    try {
        const { token } = await api('POST', `/api/clinic/visits/${visit.id}/admit`);
        note('');
        await join(visit, token);
    } catch (err) {
        note(err.message);
    }
}

$('end').onclick = async () => {
    const id = current;
    // The server closes the room, which disconnects both sides.
    await api('POST', `/api/clinic/visits/${id}/end`).catch((err) => note(err.message));
    await room?.disconnect();
    note('The visit has ended.');
    void refresh();
};

$('new-visit').onsubmit = async (event) => {
    event.preventDefault();
    try {
        const { link } = await api('POST', '/api/clinic/visits', { patientName: $('patient-name').value });
        $('new-link').hidden = false;
        $('new-link').querySelector('.link').textContent = link;
        $('patient-name').value = '';
        void refresh();
    } catch (err) {
        note(err.message);
    }
};

function signedIn(yes) {
    $('sign-in').hidden = yes;
    $('lobby').hidden = !yes;
    clearInterval(polling);
    polling = null;
    if (yes) {
        void refresh();
        polling = setInterval(refresh, 2000);
    }
}

$('sign-in').onsubmit = async (event) => {
    event.preventDefault();
    try {
        await api('POST', '/api/clinic/session', { passcode: $('passcode').value });
        note('');
        signedIn(true);
    } catch (err) {
        note(err.message);
    }
};
$('sign-out').onclick = async () => {
    await api('DELETE', '/api/clinic/session');
    signedIn(false);
};

try {
    signedIn((await api('GET', '/api/clinic/session')).signedIn === true);
} catch (err) {
    note(err.message);
}
