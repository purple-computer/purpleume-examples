// The client's page: start a reading with an available reader.
import { post } from './api.js';

const REFUSED = {
  open_reading: 'You have a reading that is still open or being charged. Try again in a minute.',
  unavailable: (name) => `${name} is not available right now.`,
  busy: (name) => `${name} is in another reading.`,
  balance: (name) => `Your balance does not cover a minute with ${name}.`,
};

for (const button of document.querySelectorAll('[data-reader]')) {
  button.onclick = async () => {
    const res = await post('/api/readings/', { reader: Number(button.dataset.reader) });
    if (res.ok) return location.assign(res.data.url);
    const text = REFUSED[res.data.error];
    document.getElementById('note').textContent =
      typeof text === 'function' ? text(button.dataset.name) : text ?? res.data.error ?? `The server answered ${res.status}.`;
  };
}

// The badges and the buttons come from the server: refresh them now and then.
setInterval(() => { if (document.visibilityState === 'visible') location.reload(); }, 30000);
