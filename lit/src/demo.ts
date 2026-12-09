// The demo host page: it loads the element and drives it with attributes.
// Any page can do the same with <script type="module" src=".../video-room.js">.
import './video-room.ts';

const call = document.querySelector('video-room')!;
const form = document.querySelector<HTMLFormElement>('#join-form')!;
const log = document.querySelector<HTMLElement>('#log')!;
const count = document.querySelector<HTMLElement>('#count')!;
const field = (id: string) => document.querySelector<HTMLInputElement>(id)!;

form.addEventListener('submit', (e) => {
  e.preventDefault();
  call.toggleAttribute('no-camera', field('#audio-only').checked);
  call.setAttribute('name', field('#name').value.trim());
  // Setting room last starts the call (and changing it moves to another room).
  call.setAttribute('room', field('#room').value.trim().toLowerCase());
});

for (const type of ['joined', 'left', 'participant-count', 'error']) {
  call.addEventListener(type, (e) => {
    const detail = (e as CustomEvent).detail;
    log.textContent = `${type} ${JSON.stringify(detail)}\n${log.textContent}`;
    if (type === 'participant-count') count.textContent = `${detail.count} in the call`;
    // Clearing room lets the same room be joined again from the form.
    if (type === 'left') call.removeAttribute('room');
  });
}
