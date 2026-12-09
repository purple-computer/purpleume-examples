// The reader's page: "Available" while the box is ticked and the page is open,
// and the clients who are waiting.
import { post } from './api.js';

const box = document.getElementById('available');
box.checked = localStorage.getItem('available') === '1';

async function heartbeat() {
  await post('/api/reader/availability/', { available: box.checked });
}

box.onchange = () => {
  localStorage.setItem('available', box.checked ? '1' : '0');
  heartbeat();
};
heartbeat();

setInterval(async () => {
  if (box.checked) await heartbeat();
  // The waiting clients and today's readings, from a fresh copy of this page.
  const res = await fetch(location.href, { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
  if (!res?.ok) return;
  const fresh = new DOMParser().parseFromString(await res.text(), 'text/html');
  for (const id of ['open', 'today']) document.getElementById(id).replaceWith(fresh.getElementById(id));
}, 10000);
