// The script your site's embed block loads. It finds every element with
// data-purpleume-room, draws a small form in it, and on Join asks the token
// function for a token and joins the room with the purpleUMe browser SDK.
//
//   <div data-purpleume-room="lobby"></div>
//   <script type="module" src="https://YOUR-TOKEN-HOST/embed.js"></script>
//
// data-token-url is optional: by default the token function next to this file.
// The SDK comes from jsDelivr, pinned to one version. The README's snippet
// preloads it with an integrity hash, so the browser refuses any other bytes.
import { PurpleumeError, Room } from 'https://cdn.jsdelivr.net/npm/@purpleume/rtc@0.1.0-beta.3/dist/index.js';

const DEFAULT_TOKEN_URL = new URL('api/token', import.meta.url).href;

// Styles live in a shadow root, so the site's CSS and this widget's CSS do
// not touch each other.
const CSS = `
  :host { display: block; font: 15px/1.5 system-ui, sans-serif; color: #1d1b2e; }
  form, .controls { display: flex; flex-wrap: wrap; gap: .5rem; align-items: end; margin-bottom: .75rem; }
  label { display: grid; gap: .2rem; font-size: .85rem; }
  input { padding: .45rem .6rem; border: 1px solid #c9c6da; border-radius: 6px; font: inherit; }
  button { padding: .5rem 1rem; border: 0; border-radius: 6px; background: #3f3a8f; color: #fff; font: inherit; cursor: pointer; }
  button.secondary { background: #e3e1f0; color: #1d1b2e; }
  button:disabled { opacity: .5; cursor: default; }
  .status { min-height: 1.5em; margin: 0 0 .5rem; color: #4d4a63; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: .5rem; }
  .tile { position: relative; background: #000; border-radius: 8px; overflow: hidden; aspect-ratio: 16 / 9; }
  .tile video { width: 100%; height: 100%; object-fit: cover; }
  .tile span { position: absolute; left: .5rem; bottom: .4rem; padding: 0 .4rem; border-radius: 4px; background: rgb(0 0 0 / .55); color: #fff; font-size: .8rem; }
  [hidden] { display: none !important; }
`;

const HTML = `
  <form part="form">
    <label>Your name <input name="name" required maxlength="40" autocomplete="nickname"></label>
    <label>Passcode <input name="passcode" type="password" required autocomplete="off"></label>
    <button name="join">Join</button>
  </form>
  <div class="controls" hidden>
    <button class="secondary" name="mute" type="button">Mute</button>
    <button class="secondary" name="camera" type="button">Camera off</button>
    <button class="secondary" name="sound" type="button" hidden>Play sound</button>
    <button name="leave" type="button">Leave</button>
  </div>
  <p class="status" role="status">Not connected</p>
  <div class="grid"></div>
`;

/** Turns one container into a video room. */
function mount(container) {
  if (container.shadowRoot) return; // the builder ran the script twice
  const roomName = container.dataset.purpleumeRoom;
  const tokenUrl = container.dataset.tokenUrl || DEFAULT_TOKEN_URL;
  const root = container.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${CSS}</style>${HTML}`;
  const form = root.querySelector('form');
  const controls = root.querySelector('.controls');
  const grid = root.querySelector('.grid');
  const button = (name) => root.querySelector(`button[name="${name}"]`);
  const show = (text) => { root.querySelector('.status').textContent = text; };

  let room;
  let seat; // lets the token function give this visitor a new token on reconnect

  async function getToken() {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // No cookies: the token function knows the visitor by passcode and seat.
      credentials: 'omit',
      body: JSON.stringify({ room: roomName, name: form.elements.name.value, passcode: seat ? undefined : form.elements.passcode.value, seat }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `token: HTTP ${res.status}`);
    seat = body.seat;
    return body.token;
  }

  function tileFor(identity, label) {
    let tile = [...grid.children].find((t) => t.dataset.identity === identity);
    if (!tile) {
      tile = document.createElement('div');
      tile.className = 'tile';
      tile.dataset.identity = identity;
      const name = document.createElement('span');
      name.textContent = label;
      tile.append(name);
      grid.append(tile);
    }
    return tile;
  }

  function reset(text) {
    room = undefined;
    seat = undefined;
    grid.replaceChildren();
    controls.hidden = true;
    button('sound').hidden = true;
    button('mute').textContent = 'Mute';
    button('camera').textContent = 'Camera off';
    form.hidden = false;
    button('join').disabled = false;
    show(text);
  }

  // purpleume:excerpt start
  form.onsubmit = async (event) => {
    event.preventDefault();
    button('join').disabled = true;
    show('Connecting...');
    try {
      // With getToken, the SDK fetches a new token itself when it reconnects.
      room = await Room.connect(await getToken(), { getToken });
      form.elements.passcode.value = ''; // the seat replaces it from here on

      room.on('trackSubscribed', ({ participant, track }) => {
        const el = track.attach();
        if (track.kind === 'video') tileFor(participant.identity, participant.name ?? participant.identity).prepend(el);
        else { el.hidden = true; grid.append(el); }
      });
      room.on('trackUnsubscribed', ({ track }) => track.detach().forEach((el) => el.remove()));
      room.on('participantLeft', ({ participant }) => {
        [...grid.children].find((t) => t.dataset.identity === participant.identity)?.remove();
      });
      room.on('reconnecting', () => show('Reconnecting...'));
      room.on('reconnected', () => show('In the room'));
      room.on('disconnected', ({ reason }) => reset(`Left the room: ${reason}`));
      // Embedded pages often may not play sound until the visitor clicks.
      room.on('playbackBlocked', () => { button('sound').hidden = false; });

      form.hidden = true;
      controls.hidden = false;
      show('In the room');
      const camera = await room.localParticipant.publishCamera();
      tileFor(room.localParticipant.identity, `${form.elements.name.value} (you)`).prepend(camera.track.attach());
      await room.localParticipant.publishMicrophone();
    } catch (err) {
      await room?.disconnect();
      reset(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err.message ?? err));
    }
  };
  // purpleume:excerpt end

  button('mute').onclick = async () => {
    const muted = button('mute').textContent === 'Mute';
    await room.localParticipant.setMuted('microphone', muted);
    button('mute').textContent = muted ? 'Unmute' : 'Mute';
  };
  button('camera').onclick = async () => {
    const off = button('camera').textContent === 'Camera off';
    await room.localParticipant.setMuted('camera', off);
    button('camera').textContent = off ? 'Camera on' : 'Camera off';
  };
  button('leave').onclick = () => room?.disconnect();
  button('sound').onclick = async () => {
    await room.resumePlayback();
    button('sound').hidden = room.playbackBlockedElements.length === 0;
  };
  // Leaving the page leaves the room at once, instead of after a timeout.
  window.addEventListener('pagehide', () => room?.disconnect());
}

function mountAll() {
  document.querySelectorAll('[data-purpleume-room]').forEach(mount);
}
// Some builders insert embeds after the page has loaded (Framer, client-side
// navigation), so look again when the document changes.
mountAll();
new MutationObserver(mountAll).observe(document.documentElement, { childList: true, subtree: true });
