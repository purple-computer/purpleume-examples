// WatchService: the viewer's side. Watches with a view-only token, raises a
// hand, and joins again on stage and back with the token the server gives.
// Provided by WatchComponent, so leaving the page leaves the room and turns
// the camera off.
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Room } from '@purpleume/rtc';

import { ApiService, sleep } from './api.service';
import { message, spendingLimit, stageOf, watchRoom } from './stage-view';

export type Phase = 'idle' | 'connecting' | 'watching' | 'stopped';
/** Where the server says this viewer is. */
export type Place = 'audience' | 'raised' | 'stage';

type TokenAnswer = { state: Place; token: string };

const SPENDING_LIMIT_NOTE = 'The stream is not available right now: this site reached its monthly spending limit. Try again later.';

@Injectable()
export class WatchService {
  readonly #api = inject(ApiService);
  readonly phase = signal<Phase>('idle');
  readonly place = signal<Place>('audience');
  readonly note = signal('');
  readonly room = signal<Room | null>(null);
  // The room object changes in place; this number changes with it.
  readonly #version = signal(0);
  readonly stage = computed(() => {
    this.#version();
    const room = this.room();
    return room ? stageOf(room, ['host', 'studio']) : { tiles: [], moderationPaused: false };
  });
  readonly reconnecting = computed(() => {
    this.#version();
    return this.room()?.state === 'reconnecting';
  });
  readonly playbackBlocked = computed(() => {
    this.#version();
    return (this.room()?.playbackBlockedElements.length ?? 0) > 0;
  });

  // Every connection gets a new number. Work started for an older number
  // stops as soon as it notices.
  #generation = 0;
  // The connection whose page is asking /api/me now, or -1.
  #pollGen = -1;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      ++this.#generation;
      void this.room()?.disconnect();
    });
  }

  #refresh = () => this.#version.update((n) => n + 1);

  // With getToken, the SDK can fetch a new token when it has to reconnect. The
  // server answers with a token for where the viewer is now.
  #getToken = async (): Promise<string> => {
    const res = await this.#api.post<TokenAnswer>('/api/token');
    if (!res.ok || !res.body.token) throw new Error(res.body.error);
    return res.body.token;
  };

  async join(name: string): Promise<void> {
    const gen = ++this.#generation;
    this.phase.set('connecting');
    this.note.set('');
    const res = await this.#api.post<TokenAnswer>('/api/join', { name });
    if (gen !== this.#generation) return;
    if (!res.ok) return this.#stopWith(res.body.error ?? '');
    await this.#connect(gen, res.body.token!, res.body.state!);
  }

  /** Leaves the room and joins again with a token for where the viewer is now. */
  async #rejoin(why: string): Promise<void> {
    const gen = ++this.#generation;
    this.note.set(why);
    this.phase.set('connecting');
    await this.#hangUp();
    const res = await this.#api.post<TokenAnswer>('/api/token');
    if (gen !== this.#generation) return;
    if (!res.ok) return this.#stopWith(res.body.error ?? '');
    await this.#connect(gen, res.body.token!, res.body.state!);
  }

  async #connect(gen: number, token: string, state: Place): Promise<void> {
    let room: Room;
    try {
      room = await Room.connect(token, { getToken: this.#getToken });
    } catch (err) {
      if (gen !== this.#generation) return;
      return this.#stopWith(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
    }
    if (gen !== this.#generation) {
      await room.disconnect();
      return;
    }
    this.room.set(room);
    this.place.set(state);
    watchRoom(room, this.#refresh);
    room.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      // The room was closed because the purpleUMe account reached its
      // spending limit. It is not the host sending a guest back.
      if (spendingLimit(error)) return void this.#stopWith(SPENDING_LIMIT_NOTE);
      if (reason === 'kicked' && this.place() === 'stage') {
        // Moderation removed this guest: off the stage, then watch again.
        if (error?.reason === 'moderation') {
          void this.#api.post('/api/leave-stage').then(() => this.#rejoin('Your video was flagged by moderation, so you are back in the audience.'));
          return;
        }
        // The host sent this guest back. The server has already moved them to
        // the audience, so the next token is view-only.
        void this.#rejoin('The host sent you back to the audience.');
        return;
      }
      void this.#stopWith(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}.`);
    });
    this.phase.set('watching');
    this.#poll();

    if (state === 'stage') {
      try {
        await room.localParticipant.publishCamera();
        await room.localParticipant.publishMicrophone();
        this.note.set('You are on stage.');
      } catch (err) {
        if (gen !== this.#generation) return;
        this.note.set(`Camera or microphone: ${message(err)}. Leave the stage and try again.`);
      }
      this.#refresh();
    }
  }

  async raiseHand(raised: boolean): Promise<void> {
    const res = await this.#api.post<{ state: Place }>('/api/hand', { raised });
    if (res.ok) {
      this.place.set(res.body.state!);
      this.#poll();
    } else this.note.set(res.body.error ?? 'That did not work.');
  }

  async leaveStage(): Promise<void> {
    const gen = ++this.#generation;
    await this.#hangUp();
    await this.#api.post('/api/leave-stage');
    if (gen === this.#generation) await this.#rejoin('You left the stage.');
  }

  async resumePlayback(): Promise<void> {
    await this.room()?.resumePlayback();
    this.#refresh();
  }

  // While the hand is up or the viewer is on stage, ask where they are every
  // 2 seconds. When the host brings them on stage, join again with a token
  // that can publish.
  #poll(): void {
    const gen = this.#generation;
    if (this.#pollGen === gen) return;
    this.#pollGen = gen;
    const current = () => gen === this.#generation && this.phase() === 'watching';
    void (async () => {
      try {
        while (current() && this.place() !== 'audience') {
          await sleep(2000);
          if (!current()) return;
          const res = await this.#api.post<{ state: Place }>('/api/me').catch(() => null);
          if (!res?.ok || !current()) continue;
          const state = res.body.state!;
          if (state === 'stage' && this.place() === 'raised') {
            void this.#rejoin('The host brought you on stage.');
            return;
          }
          // On stage, the removal (the `disconnected` event) moves the page.
          if (state !== 'stage' && this.place() === 'raised') this.place.set(state);
        }
      } finally {
        if (this.#pollGen === gen) this.#pollGen = -1;
      }
    })();
  }

  async #hangUp(): Promise<void> {
    const room = this.room();
    this.room.set(null);
    if (room) await room.disconnect();
  }

  async #stopWith(why: string): Promise<void> {
    ++this.#generation;
    await this.#hangUp();
    this.note.set(why);
    this.phase.set('stopped');
  }
}
