// The viewer's side: watching, raising a hand, and joining again on stage and
// back, with @purpleume/rtc. The server (src/routes/api) decides what each
// token allows; this class asks it and joins the room. Created by the page
// while it initialises; the room is joined only from a click, in the browser.
import { Room } from '@purpleume/rtc';

import { message, spendingLimit } from './rtc-errors.ts';
import { errorOf, post, sleep, watchRoom } from './stage-view.ts';

export type Phase = 'idle' | 'connecting' | 'watching' | 'stopped';
/** Where the server says this viewer is. */
export type Place = 'audience' | 'raised' | 'stage';

const SPENDING_LIMIT_NOTE = 'The stream is not available right now: this site reached its monthly spending limit. Try again later.';

// With getToken, the SDK can fetch a new token when it has to reconnect. The
// server answers with a token for where the viewer is now.
async function getToken(): Promise<string> {
  const res = await post('/api/token');
  if (!res.ok) throw new Error(await errorOf(res));
  return ((await res.json()) as { token: string }).token;
}

export class Watch {
  phase = $state<Phase>('idle');
  place = $state<Place>('audience');
  note = $state('');
  name = $state('');

  // The Room stays a plain field, never wrapped in a $state proxy. `#version`
  // tells the page when the room changed inside.
  #room: Room | null = null;
  #version = $state(0);
  #refresh = () => void this.#version++;
  // Every connection gets a new number. Work started for an older number
  // stops as soon as it notices.
  #generation = 0;

  /** The room, read so that the page follows its changes. */
  get room(): Room | null {
    return this.#version >= 0 ? this.#room : null;
  }
  get version(): number {
    return this.#version;
  }
  get reconnecting(): boolean {
    return this.room?.state === 'reconnecting';
  }
  get playbackBlocked(): boolean {
    return (this.room?.playbackBlockedElements.length ?? 0) > 0;
  }

  constructor() {
    // While the hand is up, ask where the viewer is every 2 seconds. When the
    // host brings them on stage, join again with a token that can publish. On
    // stage, the removal (the `disconnected` event) moves the page.
    $effect(() => {
      if (this.phase !== 'watching' || this.place !== 'raised') return;
      let stop = false;
      void (async () => {
        while (!stop) {
          await sleep(2000);
          if (stop) return;
          const res = await post('/api/me').catch(() => null);
          if (stop || !res?.ok) continue;
          const { state } = (await res.json()) as { state: Place };
          if (stop || this.place !== 'raised') return;
          if (state === 'stage') return void this.#rejoin('The host brought you on stage.');
          this.place = state;
        }
      })();
      return () => (stop = true);
    });
  }

  async join(): Promise<void> {
    const gen = ++this.#generation;
    this.phase = 'connecting';
    this.note = '';
    const res = await post('/api/join', { name: this.name });
    if (gen !== this.#generation) return;
    if (!res.ok) return this.#stopWith(await errorOf(res));
    const body = (await res.json()) as { token: string; state: Place };
    await this.#connect(gen, body.token, body.state);
  }

  /** Leaves the room and joins again with a token for where the viewer is now. */
  async #rejoin(why: string): Promise<void> {
    const gen = ++this.#generation;
    this.note = why;
    this.phase = 'connecting';
    await this.#hangUp();
    const res = await post('/api/token');
    if (gen !== this.#generation) return;
    if (!res.ok) return this.#stopWith(await errorOf(res));
    const body = (await res.json()) as { token: string; state: Place };
    await this.#connect(gen, body.token, body.state);
  }

  async #connect(gen: number, token: string, state: Place): Promise<void> {
    let room: Room;
    try {
      room = await Room.connect(token, { getToken });
    } catch (err) {
      if (gen !== this.#generation) return;
      return this.#stopWith(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
    }
    if (gen !== this.#generation) return void (await room.disconnect());
    this.#room = room;
    this.place = state;
    watchRoom(room, this.#refresh);
    room.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      // The room was closed because the account reached its spending limit.
      if (spendingLimit(error)) return void this.#stopWith(SPENDING_LIMIT_NOTE);
      if (reason === 'kicked' && this.place === 'stage') {
        // Moderation removed this guest: off the stage, then watch again.
        if (error?.reason === 'moderation') {
          void post('/api/leave-stage').then(() => this.#rejoin('Your video was flagged by moderation, so you are back in the audience.'));
          return;
        }
        // The host sent this guest back. The server has already moved them
        // to the audience, so the next token is view-only.
        return void this.#rejoin('The host sent you back to the audience.');
      }
      void this.#stopWith(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}.`);
    });
    this.phase = 'watching';
    this.#refresh();
    if (state !== 'stage') return;
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      this.note = 'You are on stage.';
    } catch (err) {
      if (gen === this.#generation) this.note = `Camera or microphone: ${message(err)}. Leave the stage and try again.`;
    }
    this.#refresh();
  }

  async #hangUp(): Promise<void> {
    const room = this.#room;
    this.#room = null;
    this.#refresh();
    if (room) await room.disconnect();
  }

  async #stopWith(why: string): Promise<void> {
    ++this.#generation;
    await this.#hangUp();
    this.note = why;
    this.phase = 'stopped';
  }

  async raiseHand(raised: boolean): Promise<void> {
    const res = await post('/api/hand', { raised });
    if (res.ok) this.place = ((await res.json()) as { state: Place }).state;
    else this.note = await errorOf(res);
  }

  async leaveStage(): Promise<void> {
    const gen = ++this.#generation;
    await this.#hangUp();
    await post('/api/leave-stage');
    if (gen === this.#generation) await this.#rejoin('You left the stage.');
  }

  /** Some browsers do not play sound until the user clicks something: call it from the click. */
  resumePlayback(): void {
    void this.#room?.resumePlayback().then(this.#refresh);
  }

  /** Leaving the page leaves the room and turns the camera off. */
  destroy(): void {
    ++this.#generation;
    void this.#room?.disconnect();
  }
}
