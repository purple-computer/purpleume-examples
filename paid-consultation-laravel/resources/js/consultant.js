// The consultant's page: sign-in, publishing slots, the bookings.
import { formatTime, price } from './format.js';

const $ = (id) => document.getElementById(id);
const error = (text) => void ($('error').textContent = text);
const json = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function show(signedIn) {
    $('sign-in').hidden = signedIn;
    $('signed-in').hidden = !signedIn;
    if (signedIn) void load();
}

async function load() {
    const res = await fetch('/api/consultant/slots');
    if (res.status === 401) return show(false);
    const { slots = [] } = await res.json().catch(() => ({}));
    $('none').hidden = slots.length > 0;
    $('slots').replaceChildren(
        ...slots.map((slot) => {
            const li = document.createElement('li');
            li.append(`${formatTime(slot.start)}, ${Math.round((slot.end - slot.start) / 60_000)} minutes, ${price(slot.price, slot.currency)}: `);
            if (!slot.booking) {
                const remove = Object.assign(document.createElement('button'), { textContent: 'Remove' });
                remove.onclick = async () => {
                    const r = await fetch(`/api/consultant/slots/${slot.id}`, { method: 'DELETE' });
                    if (!r.ok) error((await r.json().catch(() => ({}))).error ?? `The server answered ${r.status}.`);
                    void load();
                };
                li.append('free ', remove);
            } else if (slot.booking.status === 'pending') {
                li.append(`${slot.booking.clientName} is paying`);
            } else {
                li.append(`booked by ${slot.booking.clientName} `, Object.assign(document.createElement('a'), { href: `/consultant/booking/${slot.booking.id}`, textContent: 'Open' }));
            }
            return li;
        }),
    );
}

$('sign-in').onsubmit = async (event) => {
    event.preventDefault();
    const res = await fetch('/api/consultant/session', json('POST', { passcode: $('passcode').value }));
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return error(body.error ?? `The server answered ${res.status}.`);
    error('');
    show(true);
};
$('add-slot').onsubmit = async (event) => {
    event.preventDefault();
    error('');
    const res = await fetch('/api/consultant/slots', json('POST', {
        // datetime-local is this computer's local time; the server gets UTC.
        start: new Date($('start').value).toISOString(),
        minutes: Number($('minutes').value),
        price: Math.round(Number($('price').value) * 100),
    }));
    if (!res.ok) error((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    else $('start').value = '';
    void load();
};
$('sign-out').onclick = async () => {
    await fetch('/api/consultant/session', { method: 'DELETE' });
    show(false);
};

const session = await (await fetch('/api/consultant/session')).json().catch(() => ({}));
if (session.error) error(session.error);
else show(session.signedIn === true);
setInterval(() => { if (!$('signed-in').hidden) void load(); }, 20_000);
