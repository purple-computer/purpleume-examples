// The consultant's page: sign-in, publishing slots, the bookings.
import { $, errorOf, formatTime, minutesOf, price, send, showError } from './common.js';

let timer = null;

function signedIn(yes) {
  $('sign-in').hidden = yes;
  $('signed-in').hidden = !yes;
  clearInterval(timer);
  if (yes) {
    void load();
    timer = setInterval(() => void load(), 20_000);
  }
}

async function load() {
  const res = await fetch('/api/consultant/slots');
  if (res.status === 401) return signedIn(false);
  if (!res.ok) return;
  const { slots } = await res.json();
  $('no-slots').hidden = slots.length > 0;
  $('slots').replaceChildren(
    ...slots.map((slot) => {
      const li = document.createElement('li');
      li.dataset.slot = slot.id;
      li.append(`${formatTime(slot.start)}, ${minutesOf(slot)} minutes, ${price(slot.price, slot.currency)}: `);
      if (!slot.booking) {
        const b = document.createElement('button');
        b.textContent = 'Remove';
        b.onclick = () => void remove(slot.id);
        li.append('free ', b);
      } else if (slot.booking.status === 'pending') {
        li.append(`${slot.booking.clientName} is paying`);
      } else {
        const a = document.createElement('a');
        a.href = `/consultant/booking/${slot.booking.id}`;
        a.textContent = 'Open';
        li.append(`booked by ${slot.booking.clientName} `, a);
      }
      return li;
    }),
  );
}

async function remove(id) {
  const res = await send('DELETE', `/api/consultant/slots/${id}`);
  showError(res.ok ? '' : await errorOf(res));
  void load();
}

$('sign-in').onsubmit = async (e) => {
  e.preventDefault();
  const res = await send('POST', '/api/consultant/session', { passcode: $('passcode').value });
  if (!res.ok) return showError(await errorOf(res));
  $('passcode').value = '';
  showError('');
  signedIn(true);
};
$('add-slot').onsubmit = async (e) => {
  e.preventDefault();
  showError('');
  const res = await send('POST', '/api/consultant/slots', {
    // datetime-local is this computer's local time; the server gets UTC.
    start: new Date($('start').value).toISOString(),
    minutes: Number($('minutes').value),
    price: Math.round(Number($('price').value) * 100),
  });
  if (!res.ok) showError(await errorOf(res));
  else $('start').value = '';
  void load();
};
$('sign-out').onclick = async () => {
  await send('DELETE', '/api/consultant/session');
  signedIn(false);
};

const res = await fetch('/api/consultant/session');
const answer = await res.json().catch(() => ({}));
if (answer.error) showError(answer.error);
else signedIn(answer.signedIn);
