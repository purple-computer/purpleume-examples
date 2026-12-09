// The client's page: free slots, and booking one. Paying happens on Stripe's page.
import { formatTime, price } from './format.js';

const $ = (id) => document.getElementById(id);
let chosen = null;

async function load() {
    const res = await fetch('/api/slots');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return void ($('error').textContent = body.error ?? body.message ?? `The server answered ${res.status}.`);
    $('empty').hidden = body.slots.length > 0;
    $('slots').replaceChildren(
        ...body.slots.map((slot) => {
            const li = document.createElement('li');
            li.append(`${formatTime(slot.start)}, ${Math.round((slot.end - slot.start) / 60_000)} minutes, ${price(slot.price, slot.currency)} `);
            const book = Object.assign(document.createElement('button'), { textContent: 'Book' });
            book.onclick = () => choose(slot);
            li.append(book);
            return li;
        }),
    );
}

function choose(slot) {
    chosen = slot;
    $('book').hidden = !slot;
    if (slot) $('chosen').textContent = `${formatTime(slot.start)}, ${price(slot.price, slot.currency)}. You pay with Stripe on the next page.`;
}

$('cancel').onclick = () => choose(null);
$('book').onsubmit = async (event) => {
    event.preventDefault();
    $('pay').disabled = true;
    $('pay').textContent = 'Opening the payment...';
    $('error').textContent = '';
    const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slotId: chosen.id, name: $('name').value }),
    });
    const body = await res.json().catch(() => ({}));
    // To Stripe Checkout. Stripe sends the client back to /booking/<id>.
    if (res.ok) return window.location.assign(body.checkoutUrl);
    $('error').textContent = body.error ?? body.message ?? `The server answered ${res.status}.`;
    $('pay').disabled = false;
    $('pay').textContent = 'Pay and book';
    choose(null);
    void load();
};
void load();
