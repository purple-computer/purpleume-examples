// The reader's page: sign-in, "Available", the clients who paid and are waiting.
import { api, setCsrf } from 'api';

const $ = (s) => document.querySelector(s);
let heartbeat = null;
let poll = null;

function showError(text) {
    $('#error').textContent = text;
    $('#error').hidden = !text;
}

function show(signedIn) {
    $('#sign-in').hidden = signedIn;
    $('#desk').hidden = !signedIn;
    clearInterval(poll);
    if (signedIn) {
        void loadReadings();
        poll = setInterval(() => void loadReadings(), 5000);
    }
}

// While "Available" is on, the page tells the server every 10 seconds.
// Closing the page stops it, and the server counts the reader as away 30
// seconds later.
function setAvailable(on) {
    const send = (value) => api('/api/reader/availability', { method: 'POST', body: JSON.stringify({ available: value }) });
    clearInterval(heartbeat);
    void send(on);
    if (on) heartbeat = setInterval(() => void send(true), 10_000);
}

function item(r, text) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `/reader/reading/${r.id}`;
    a.textContent = 'Open';
    // Names are set as text, never as HTML.
    li.append(text, ' ', a);
    return li;
}

async function loadReadings() {
    const { res, body } = await api('/api/reader/readings');
    if (res.status === 401) return show(false);
    if (!res.ok) return;
    const waiting = body.readings.filter((r) => r.status === 'authorized' && !r.ended);
    const done = body.readings.filter((r) => !(r.status === 'authorized' && !r.ended));
    const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('#waiting').replaceChildren(...waiting.map((r) => item(r, `${r.clientName}, up to ${r.maxMinutes} minutes, since ${time(r.createdAt)}`)));
    $('#done').replaceChildren(
        ...done.map((r) => item(r, `${r.clientName}: ${r.status === 'charged' ? `${r.billedMinutes} min charged` : r.status === 'released' ? 'nothing charged' : 'ending'}`)),
    );
    $('#nobody').hidden = waiting.length > 0;
    $('#none').hidden = done.length > 0;
}

$('#sign-in').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { res, body } = await api('/api/reader/session', { method: 'POST', body: JSON.stringify({ passcode: e.target.passcode.value }) });
    if (res.ok) {
        setCsrf(body.csrfToken);
        showError('');
        show(true);
    } else {
        showError(body.error ?? `The server answered ${res.status}.`);
    }
});
$('#available').addEventListener('change', (e) => setAvailable(e.target.checked));
$('#sign-out').addEventListener('click', async () => {
    $('#available').checked = false;
    setAvailable(false);
    setCsrf((await api('/api/reader/session', { method: 'DELETE' })).body.csrfToken);
    show(false);
});

void api('/api/reader/session').then(({ body }) => (body.error ? showError(body.error) : show(body.signedIn)));
