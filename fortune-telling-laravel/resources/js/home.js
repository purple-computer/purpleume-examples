// The client's page: the price, the longest reading, and the way to Stripe.
import { api, money } from './money.js';

const $ = (s) => document.querySelector(s);
const form = $('#book');
let status = null;
let busy = false;

function showError(text) {
    $('#error').textContent = text;
    $('#error').hidden = !text;
}

function render() {
    $('#loading').hidden = Boolean(status);
    $('#offer').hidden = !status;
    if (!status) return;
    $('#price').textContent = money(status.pricePerMinute, status.currency);
    $('#away').hidden = status.readerAvailable;
    const select = form.minutes;
    if (select.options.length === 0) {
        for (const m of status.choices) select.add(new Option(`${m} minutes (${money(m * status.pricePerMinute, status.currency)})`, String(m)));
    }
    const button = form.querySelector('button');
    button.disabled = busy || !form.name.value.trim() || !status.readerAvailable;
    button.textContent = busy ? 'Opening the payment...' : 'Continue to payment';
}

async function load() {
    const { res, body } = await api('/api/status');
    if (res.ok) status = body;
    else if (res.status !== 429) showError(body.error ?? `The server answered ${res.status}.`);
    render();
}

form.addEventListener('input', render);
form.addEventListener('submit', async (e) => {
    e.preventDefault();
    busy = true;
    showError('');
    render();
    const { res, body } = await api('/api/readings', {
        method: 'POST',
        body: JSON.stringify({ name: form.name.value, minutes: Number(form.minutes.value) }),
    });
    if (res.ok) {
        // To Stripe Checkout. Stripe sends the client back to /reading/<id>.
        window.location.assign(body.checkoutUrl);
        return;
    }
    busy = false;
    showError(body.error ?? `The server answered ${res.status}.`);
    void load();
});

void load();
setInterval(() => void load(), 10_000);
