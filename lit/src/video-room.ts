// <video-room room="lobby" name="Ana" token-url="/api/token"></video-room>
//
// A custom element for a purpleUMe call. The host page sets attributes and
// listens for events (joined, left, participant-count, error); it never
// touches the SDK. The element asks token-url for a connection token, so the
// API key secret stays on your server.
import { PurpleumeError, Room, type Participant, type Track } from '@purpleume/rtc';
import { css, html, LitElement, nothing, type PropertyValues } from 'lit';
import { repeat } from 'lit/directives/repeat.js';

/** What one tile shows. */
export interface Tile {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | undefined;
  microphone: Track | undefined;
  micMuted: boolean;
}

export type Status = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'left';

export function tileOf(p: Participant, label = p.name ?? p.identity): Tile {
  const mic = p.getPublication('microphone');
  return {
    identity: p.identity,
    name: label,
    isLocal: p.isLocal,
    camera: p.getPublication('camera')?.track,
    microphone: p.isLocal ? undefined : mic?.track, // your own sound is not played back
    micMuted: mic?.muted ?? false,
  };
}

export function describe(err: unknown): string {
  if (err instanceof PurpleumeError) {
    if (err.code === 'device_permission_denied') return 'Allow the camera and microphone for this site.';
    if (err.code === 'limit_exceeded' && err.limit === 'room_participants') return 'This room is full.';
    return `${err.code}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

export class VideoRoom extends LitElement {
  static override properties = {
    room: { type: String },
    name: { type: String },
    tokenUrl: { type: String, attribute: 'token-url' },
    muted: { type: Boolean },
    noCamera: { type: Boolean, attribute: 'no-camera' },
    tiles: { state: true },
    status: { state: true },
    error: { state: true },
  };

  // Host pages restyle the element with these custom properties and with
  // ::part(grid), ::part(tile), ::part(toolbar) and ::part(button).
  static override styles = css`
    :host { display: block; --video-room-gap: 0.5rem; --video-room-radius: 8px; --video-room-accent: #3f3a8f; --video-room-tile-bg: #000; }
    [part='toolbar'] { display: flex; flex-wrap: wrap; gap: var(--video-room-gap); margin-bottom: var(--video-room-gap); }
    button { padding: 0.45rem 0.9rem; border: 0; border-radius: var(--video-room-radius); background: var(--video-room-accent); color: #fff; font: inherit; cursor: pointer; }
    button:disabled { opacity: 0.5; cursor: default; }
    [part='grid'] { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--video-room-gap); }
    [part='tile'] { position: relative; aspect-ratio: 16 / 9; overflow: hidden; border-radius: var(--video-room-radius); background: var(--video-room-tile-bg); }
    video { width: 100%; height: 100%; object-fit: cover; }
    .name { position: absolute; left: 0.4rem; bottom: 0.3rem; padding: 0 0.35rem; border-radius: 4px; background: rgb(0 0 0 / 0.55); color: #fff; font-size: 0.8rem; }
    .muted .name::after { content: ' (muted)'; }
    .status { margin: 0 0 var(--video-room-gap); font-size: 0.9rem; }
  `;

  declare room: string;
  declare name: string;
  declare tokenUrl: string;
  declare muted: boolean;
  declare noCamera: boolean;
  declare tiles: Tile[];
  declare status: Status;
  declare error: string;

  #room: Room | undefined;
  #key = ''; // the room, name and token URL of the current session
  #session = 0; // bumped on every (re)start, so a slow connect that is no longer wanted gives up
  #leaveTimer: ReturnType<typeof setTimeout> | undefined;
  #seat: string | undefined;
  #attached = new WeakMap<HTMLMediaElement, Track>();

  constructor() {
    super();
    this.room = '';
    this.name = '';
    this.tokenUrl = '';
    this.muted = false;
    this.noCamera = false;
    this.tiles = [];
    this.status = 'idle';
    this.error = '';
  }

  // A CMS or a framework may move the element: that calls disconnectedCallback
  // and connectedCallback in a row. The leave waits a tick and is cancelled
  // when the element comes back, so a move does not drop the call.
  override connectedCallback(): void {
    super.connectedCallback();
    clearTimeout(this.#leaveTimer);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#leaveTimer = setTimeout(() => {
      this.#key = '';
      void this.#stop();
    }, 0);
  }

  #emit(type: string, detail: unknown = null): void {
    // bubbles + composed: listeners on the host page get it across the shadow root.
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has('room') && !changed.has('name') && !changed.has('tokenUrl')) return;
    const key = this.room && this.tokenUrl ? JSON.stringify([this.room, this.name, this.tokenUrl]) : '';
    if (key === this.#key) return;
    this.#key = key;
    void this.#restart();
  }

  async #getToken(): Promise<string> {
    const res = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin', // your session cookie, when the endpoint is on your site
      body: JSON.stringify({ room: this.room, name: this.name || 'Guest', seat: this.#seat }),
    });
    const body = (await res.json().catch(() => ({}))) as { token?: string; seat?: string; error?: string };
    if (!res.ok || !body.token) throw new Error(body.error ?? `token: HTTP ${res.status}`);
    this.#seat = body.seat;
    return body.token;
  }

  #refresh = (): void => {
    const r = this.#room;
    if (!r) {
      this.tiles = [];
      return;
    }
    const before = this.tiles.length;
    this.tiles = [tileOf(r.localParticipant, `${this.name || 'You'} (you)`), ...[...r.remoteParticipants.values()].map((p) => tileOf(p))];
    if (this.tiles.length !== before) this.#emit('participant-count', { count: this.tiles.length });
  };

  async #stop(): Promise<void> {
    this.#session++;
    const r = this.#room;
    this.#room = undefined;
    this.#seat = undefined;
    await r?.disconnect();
  }

  async #restart(): Promise<void> {
    // Taken before any await: a later restart or leave makes this one give up.
    const session = ++this.#session;
    const old = this.#room;
    this.#room = undefined;
    this.#seat = undefined;
    await old?.disconnect();
    if (session !== this.#session || !this.#key || !this.isConnected) return;
    this.status = 'connecting';
    this.error = '';
    // purpleume:excerpt start
    try {
      // With getToken, the SDK fetches a new token itself when it reconnects.
      const getToken = () => this.#getToken();
      const r = await Room.connect(await getToken(), { getToken });
      if (session !== this.#session) {
        await r.disconnect(); // the room, the name or the token URL changed meanwhile
        return;
      }
      this.#room = r;
      for (const ev of ['participantJoined', 'participantLeft', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackPublished', 'trackUnpublished'] as const) {
        r.on(ev, this.#refresh);
      }
      r.on('reconnecting', () => (this.status = 'reconnecting'));
      r.on('reconnected', () => (this.status = 'connected'));
      r.on('disconnected', ({ reason, error }) => {
        if (this.#room === r) this.#room = undefined;
        this.status = 'left';
        if (error) this.error = describe(error);
        this.#refresh();
        this.#emit('left', { reason });
      });
      this.status = 'connected';
      this.#refresh();
      this.#emit('joined', { room: this.room, identity: r.localParticipant.identity });
      if (!this.noCamera) await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
      if (this.muted) await r.localParticipant.setMuted('microphone', true);
      this.#refresh();
    } catch (err) {
      if (session !== this.#session) return;
      this.status = 'left';
      this.error = describe(err);
      this.#emit('error', { message: this.error, code: (err as { code?: string }).code });
      await this.#stop();
    }
    // purpleume:excerpt end
  }

  /** Leave the room. The element stays on the page; change room to join again. */
  async leave(): Promise<void> {
    this.#key = '';
    await this.#stop();
  }

  async #toggle(source: 'camera' | 'microphone'): Promise<void> {
    const r = this.#room;
    const pub = r?.localParticipant.getPublication(source);
    if (!r || !pub) return;
    try {
      await r.localParticipant.setMuted(source, !pub.muted);
    } catch (err) {
      this.error = describe(err); // forbidden: the server muted it
    }
    this.#refresh();
  }

  // After Lit has created or reused the <video> and <audio> elements, give
  // each one its track. repeat() keys the tiles by identity, so an element
  // keeps its track while other people come and go.
  protected override updated(): void {
    for (const el of this.renderRoot.querySelectorAll<HTMLMediaElement>('video[data-identity], audio[data-identity]')) {
      const tile = this.tiles.find((t) => t.identity === el.dataset.identity);
      const track = el instanceof HTMLVideoElement ? tile?.camera : tile?.microphone;
      const old = this.#attached.get(el);
      if (old === track) continue;
      old?.detach(el);
      if (track) {
        track.attach(el);
        this.#attached.set(el, track);
      } else {
        this.#attached.delete(el);
      }
    }
  }

  protected override render() {
    const me = this.#room?.localParticipant;
    const live = this.status === 'connected';
    return html`
      <p class="status" part="status">${this.#statusText()}</p>
      ${this.error ? html`<p class="status" part="error" role="alert">${this.error}</p>` : nothing}
      <div part="toolbar">
        <button part="button" id="mute" ?disabled=${!live} @click=${() => this.#toggle('microphone')}>
          ${me?.getPublication('microphone')?.muted ? 'Unmute' : 'Mute'}
        </button>
        ${this.noCamera
          ? nothing
          : html`<button part="button" id="camera" ?disabled=${!live} @click=${() => this.#toggle('camera')}>
              ${me?.getPublication('camera')?.muted ? 'Camera on' : 'Camera off'}
            </button>`}
        <button part="button" id="leave" ?disabled=${!live} @click=${() => this.leave()}>Leave</button>
      </div>
      <div part="grid">
        ${repeat(
          this.tiles,
          (t) => t.identity,
          (t) => html`<div part="tile" class=${t.micMuted ? 'muted' : ''}>
            <video data-identity=${t.identity}></video>
            ${t.isLocal ? nothing : html`<audio data-identity=${t.identity} hidden></audio>`}
            <span class="name">${t.name}</span>
          </div>`,
        )}
      </div>
    `;
  }

  #statusText(): string {
    switch (this.status) {
      case 'connecting':
        return `Connecting to ${this.room}...`;
      case 'connected':
        return `In room ${this.room}`;
      case 'reconnecting':
        return 'Reconnecting...';
      case 'left':
        return 'Left the room.';
      default:
        return this.room ? 'Waiting for token-url.' : 'Set the room attribute to join.';
    }
  }
}

if (!customElements.get('video-room')) customElements.define('video-room', VideoRoom);

declare global {
  interface HTMLElementTagNameMap {
    'video-room': VideoRoom;
  }
}
