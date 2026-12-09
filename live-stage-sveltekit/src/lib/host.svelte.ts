// The host's side once signed in: going live, the OBS settings, raised hands
// and the stage. Created by the host page after the sign-in; start() runs in
// the browser only (from onMount) and returns the function that stops it all.
import { Room } from '@purpleume/rtc';

import { message, spendingLimit } from './rtc-errors.ts';
import { errorOf, post, sleep, watchRoom } from './stage-view.ts';

export type Person = { id: string; name: string; identity?: string };
export type Whip = { server: string; token: string; hours: number };

const SPENDING_LIMIT_NOTE =
  'The room was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then reload the page.';

async function getToken(): Promise<string> {
  const res = await post('/api/host/token');
  if (!res.ok) throw new Error(await errorOf(res));
  return ((await res.json()) as { token: string }).token;
}

export class Host {
  note = $state('');
  hands = $state.raw<Person[]>([]);
  stage = $state.raw<Person[]>([]);
  whip = $state.raw<Whip | null>(null);

  // The Room stays a plain field, never wrapped in a $state proxy.
  #room: Room | null = null;
  #version = $state(0);
  #refresh = () => void this.#version++;
  readonly #onSignedOut: () => void;

  constructor(onSignedOut: () => void) {
    this.#onSignedOut = onSignedOut;
  }

  get room(): Room | null {
    return this.#version >= 0 ? this.#room : null;
  }
  get version(): number {
    return this.#version;
  }
  get live(): boolean {
    return (this.room?.localParticipant.publications.size ?? 0) > 0;
  }
  /** The identities in the room, to tell a guest who is still joining. */
  get inRoom(): Set<string> {
    return new Set(this.room ? [...this.room.remoteParticipants.values()].map((p) => p.identity) : []);
  }
  get playbackBlocked(): boolean {
    return (this.room?.playbackBlockedElements.length ?? 0) > 0;
  }

  start(): () => void {
    let stopped = false;
    // Raised hands and the stage, every 2 seconds. A 401: the sign-in expired.
    void (async () => {
      while (!stopped) {
        const res = await post('/api/host/stage').catch(() => null);
        if (stopped) return;
        if (res?.status === 401) return this.#onSignedOut();
        if (res?.ok) {
          const body = (await res.json()) as { hands: Person[]; stage: Person[] };
          this.hands = body.hands;
          this.stage = body.stage;
        }
        await sleep(2000);
      }
    })();
    // Joins the room at once: to see the guests, and to go live with the camera.
    void (async () => {
      try {
        const room = await Room.connect(await getToken(), { getToken });
        if (stopped) return void room.disconnect();
        this.#room = room;
        watchRoom(room, this.#refresh);
        room.on('disconnected', ({ reason, error }) => {
          this.note = spendingLimit(error)
            ? SPENDING_LIMIT_NOTE
            : `Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}. Reload the page to join again.`;
          this.#room = null;
          this.#refresh();
        });
        this.#refresh();
      } catch (err) {
        if (!stopped) this.note = spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`;
      }
    })();
    return () => {
      stopped = true;
      void this.#room?.disconnect();
    };
  }

  async goLive(): Promise<void> {
    const room = this.#room;
    if (!room) return;
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      this.note = '';
    } catch (err) {
      this.note = `Camera or microphone: ${message(err)}`;
    }
    this.#refresh();
  }

  async stopCamera(): Promise<void> {
    const room = this.#room;
    if (!room) return;
    await room.localParticipant.unpublish('camera');
    await room.localParticipant.unpublish('microphone');
    this.#refresh();
  }

  /** Bring on stage or send back: the server decides, the viewer's page follows. */
  async act(path: '/api/host/bring' | '/api/host/send-back', viewer: string): Promise<void> {
    const res = await post(path, { viewer });
    this.note = res.ok ? '' : await errorOf(res);
  }

  async showWhip(): Promise<void> {
    const res = await post('/api/host/whip');
    if (res.ok) this.whip = (await res.json()) as Whip;
    else this.note = await errorOf(res);
  }

  resumePlayback(): void {
    void this.#room?.resumePlayback().then(this.#refresh);
  }
}
