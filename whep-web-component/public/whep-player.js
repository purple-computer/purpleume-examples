// <whep-player>: plays a purpleUMe room over WHEP, with the browser's own
// RTCPeerConnection and fetch. No SDK, no framework, no build step.
//
//   <script type="module" src="https://your-server.example/whep-player.js"></script>
//   <whep-player token-url="https://your-server.example/api/viewer-token"></whep-player>
//
// Attributes
//   token-url  required. GET answers {"token": "..."}: a token that can watch
//   endpoint   the WHEP endpoint of the token's region
//              (default https://global.rtc.purpleume.com/whep)
//   identity   optional: play only this participant
//   source     optional: camera, screen and/or microphone, separated by spaces
//   muted      start without sound
//   status     set by the element: connecting, waiting, live or offline
// Events: live, offline (detail.reason), error (detail.status, detail.message),
//         session-ended (detail.status of the DELETE)
// CSS parts: video, overlay, button

export const DEFAULT_ENDPOINT = 'https://global.rtc.purpleume.com/whep';
export const FIRST_DELAY = 1000;
export const MAX_DELAY = 30_000;

/** The endpoint with the identity and source choices as WHEP query parameters. */
export function whepUrl(endpoint, { identity, source } = {}) {
  const url = new URL(endpoint || DEFAULT_ENDPOINT);
  if (identity) url.searchParams.append('identity', identity);
  for (const s of (source ?? '').split(/[\s,]+/).filter(Boolean)) url.searchParams.append('source', s);
  return url.href;
}

/** The wait before the next attempt: 1, 2, 4 ... up to 30 seconds. */
export function nextDelay(previous) {
  return previous ? Math.min(previous * 2, MAX_DELAY) : FIRST_DELAY;
}

/** 401 and 403 do not get better by trying again; everything else may. */
export function shouldRetry(status) {
  return status !== 401 && status !== 403;
}

export class WhepError extends Error {
  constructor(status, text, final = !shouldRetry(status)) {
    // Error bodies are plain text: "code: human readable message".
    super(text || `HTTP ${status}`);
    this.status = status;
    this.final = final; // trying again does not help
  }
}

// The answer must be complete, so wait until the browser has gathered all of
// its ICE candidates before sending the offer.
function iceGatheringComplete(pc, timeoutMs = 2000) {
  return new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    const timer = setTimeout(done, timeoutMs); // send what there is
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(timer); done(); }
    });
  });
}

const STYLE = `
  :host { display: block; position: relative; aspect-ratio: 16 / 9; background: #000; overflow: hidden; }
  video { width: 100%; height: 100%; object-fit: contain; display: block; }
  .overlay { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(0 0 0 / .35); }
  .overlay[hidden] { display: none; }
  button { font: inherit; padding: .6rem 1.2rem; border: 0; border-radius: 6px; background: #fff; color: #111; cursor: pointer; }
`;

// In Node (the tests) HTMLElement is undefined; the helpers above still load.
const Base = globalThis.HTMLElement ?? class {};

export class WhepPlayer extends Base {
  static observedAttributes = ['token-url', 'endpoint', 'identity', 'source'];

  #video;
  #overlay;
  #pc = null;
  #session = null; // the Location URL: the only way to stop the session
  #retryTimer = null;
  #delay = 0;
  #active = false; // the element is on the page and should play

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}</style>
      <video part="video" playsinline autoplay muted></video>
      <div class="overlay" part="overlay" hidden><button part="button" type="button">Play sound</button></div>`;
    this.#video = root.querySelector('video');
    this.#overlay = root.querySelector('.overlay');
    this.#overlay.querySelector('button').addEventListener('click', () => this.#unmute());
    // The first picture: someone is publishing and it plays.
    this.#video.addEventListener('resize', () => {
      if (this.#video.videoWidth && this.#pc) this.#setStatus('live');
    });
  }

  connectedCallback() {
    this.#active = true;
    this.#connect();
  }

  disconnectedCallback() {
    this.#active = false;
    this.#stop();
    this.#setStatus('offline', 'removed');
  }

  attributeChangedCallback(_name, before, after) {
    // A new room source while playing: start over with the new attributes.
    if (this.#active && before !== null && before !== after) {
      this.#stop();
      this.#delay = 0;
      this.#connect();
    }
  }

  /** Stops playing until start() is called (or the element is put back on a page). */
  stop() {
    this.#active = false;
    this.#stop();
    this.#setStatus('offline', 'stopped');
  }

  start() {
    if (this.#active) return;
    this.#active = true;
    this.#delay = 0;
    this.#connect();
  }

  #setStatus(status, reason) {
    if (this.getAttribute('status') === status) return;
    this.setAttribute('status', status);
    if (status === 'live') this.dispatchEvent(new CustomEvent('live'));
    if (status === 'offline') this.dispatchEvent(new CustomEvent('offline', { detail: { reason } }));
  }

  async #token() {
    const url = this.getAttribute('token-url');
    if (!url) throw new WhepError(0, 'whep-player: set the token-url attribute', true);
    // credentials: a token URL on the same site can check the visitor's session cookie.
    const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || typeof body.token !== 'string') {
      // A refused token request (401, 403) is final, like a refused WHEP request.
      throw new WhepError(res.status, body.error ?? `token: HTTP ${res.status}`);
    }
    return body.token;
  }

  async #connect() {
    clearTimeout(this.#retryTimer);
    this.#setStatus('connecting');
    try {
      await this.#start();
    } catch (err) {
      if (!this.#active) return; // stopped meanwhile
      const status = err instanceof WhepError ? err.status : 0;
      this.dispatchEvent(new CustomEvent('error', { detail: { status, message: err.message } }));
      // Network errors and 5xx: try again after a growing pause.
      if (!err.final) return this.#retry(err.message);
      this.#active = false;
      this.#stop();
      this.#setStatus('offline', err.message);
    }
  }

  #retry(reason) {
    this.#stop();
    if (!this.#active) return;
    this.#delay = nextDelay(this.#delay);
    this.#setStatus('offline', reason);
    this.#retryTimer = setTimeout(() => this.#connect(), this.#delay);
  }

  // purpleume:excerpt start
  async #start() {
    const token = await this.#token();
    const endpoint = whepUrl(this.getAttribute('endpoint'), {
      identity: this.getAttribute('identity'),
      source: this.getAttribute('source'),
    });

    const pc = new RTCPeerConnection();
    this.#pc = pc;
    // One section per track to play: one video and one audio, both receive-only.
    const video = pc.addTransceiver('video', { direction: 'recvonly' });
    const audio = pc.addTransceiver('audio', { direction: 'recvonly' });
    this.#video.srcObject = new MediaStream([video.receiver.track, audio.receiver.track]);
    this.#watch(pc, video.receiver.track);

    await pc.setLocalDescription(await pc.createOffer());
    await iceGatheringComplete(pc);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${token}` },
      body: pc.localDescription.sdp,
    });
    if (res.status !== 201) throw new WhepError(res.status, await res.text());
    const session = new URL(res.headers.get('Location'), endpoint).href; // relative to the endpoint
    if (pc !== this.#pc) {
      // Stopped while the request was on its way: end the new session too.
      fetch(session, { method: 'DELETE', keepalive: true }).catch(() => {});
      return;
    }
    this.#session = session;
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
  }
  // purpleume:excerpt end

  // Status from the connection and the picture. Reconnects when it fails.
  #watch(pc, videoTrack) {
    pc.addEventListener('connectionstatechange', () => {
      if (pc !== this.#pc) return; // an old session
      if (pc.connectionState === 'connected') {
        this.#delay = 0;
        this.#setStatus(this.#video.videoWidth ? 'live' : 'waiting');
        this.#play();
      }
      if (pc.connectionState === 'failed') this.#retry('connection lost');
    });
    // The picture stops when the publisher leaves or turns the camera off, and
    // comes back by itself. Counting decoded frames tells the two apart.
    let frames = -1;
    const timer = setInterval(async () => {
      if (pc !== this.#pc) return clearInterval(timer);
      if (pc.connectionState !== 'connected') return;
      const stats = await pc.getStats(videoTrack).catch(() => null);
      let now = 0;
      stats?.forEach((r) => { if (r.type === 'inbound-rtp') now += r.framesDecoded ?? 0; });
      if (pc !== this.#pc) return;
      if (frames >= 0) this.#setStatus(now > frames ? 'live' : 'waiting');
      frames = now;
    }, 2000);
  }

  // Plays with sound unless the muted attribute is set. Browsers refuse sound
  // before the visitor has interacted with the page: then play muted and offer
  // a button.
  async #play() {
    const v = this.#video;
    v.muted = this.hasAttribute('muted');
    try {
      await v.play();
      this.#overlay.hidden = true;
    } catch {
      v.muted = true;
      await v.play().catch(() => {});
      this.#overlay.hidden = false;
    }
  }

  #unmute() {
    this.#video.muted = false;
    this.#video.play().catch(() => {});
    this.#overlay.hidden = true;
  }

  // Ends the session at once, so that billing for this viewer stops. Without
  // the DELETE, the server ends it about 25 seconds after the connection goes.
  #stop() {
    clearTimeout(this.#retryTimer);
    const pc = this.#pc;
    const session = this.#session;
    this.#pc = null;
    this.#session = null;
    this.#video.srcObject = null;
    this.#overlay.hidden = true;
    if (!session) return pc?.close();
    // Close the connection only after the DELETE is answered: closing first can
    // end the session before the DELETE arrives, which then gets 404.
    fetch(session, { method: 'DELETE', keepalive: true })
      .then((res) => this.dispatchEvent(new CustomEvent('session-ended', { detail: { status: res.status } })))
      .catch(() => {})
      .finally(() => pc?.close());
  }
}

if (globalThis.customElements && !customElements.get('whep-player')) {
  customElements.define('whep-player', WhepPlayer);
}
