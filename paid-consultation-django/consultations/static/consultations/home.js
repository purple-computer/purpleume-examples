// The client's page: free times, then Stripe Checkout.
import { $, errorOf, formatTime, minutesOf, price, send, showError } from './common.js';

let chosen = null;

async function load() {
  const res = await fetch('/api/slots');
  $('loading').hidden = true;
  if (!res.ok) return showError(await errorOf(res));
  const { slots } = await res.json();
  $('none').hidden = slots.length > 0;
  $('slots').replaceChildren(
    ...slots.map((slot) => {
      const li = document.createElement('li');
      li.dataset.slot = slot.id;
      const text = document.createElement('span');
      text.textContent = `${formatTime(slot.start)}, ${minutesOf(slot)} minutes, ${price(slot.price, slot.currency)}`;
      const b = document.createElement('button');
      b.textContent = 'Book';
      b.onclick = () => choose(slot);
      li.append(text, ' ', b);
      return li;
    }),
  );
}

function choose(slot) {
  chosen = slot;
  $('chosen').textContent = slot ? `${formatTime(slot.start)}, ${price(slot.price, slot.currency)}. You pay with Stripe on the next page.` : '';
  $('book').hidden = !slot;
}

$('cancel').onclick = () => choose(null);
$('book').onsubmit = async (e) => {
  e.preventDefault();
  if (!chosen) return;
  $('pay').disabled = true;
  $('pay').textContent = 'Opening the payment...';
  showError('');
  const res = await send('POST', '/api/bookings', { slotId: chosen.id, name: $('name').value });
  if (res.ok) {
    // To Stripe Checkout. Stripe sends the client back to /booking/<id>.
    location.assign((await res.json()).checkoutUrl);
    return;
  }
  $('pay').disabled = false;
  $('pay').textContent = 'Pay and book';
  showError(await errorOf(res));
  choose(null);
  void load();
};

void load();
