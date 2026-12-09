// HostService: the host's side. Signs in, joins the room to see the stage and
// to go live with the camera, reads raised hands every 2 seconds, brings
// viewers on stage and sends them back, and shows the OBS settings.
// Provided by HostComponent, so leaving the page leaves the room.
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Room } from '@purpleume/rtc';

import { ApiService, sleep } from './api.service';
import { message, spendingLimit, stageOf, watchRoom } from './stage-view';

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly identity?: string;
}
export interface Whip {
  readonly server: string;
  readonly token: string;
  readonly hours: number;
}

const SPENDING_LIMIT_NOTE =
  'The room was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then reload the page.';

@Injectable()
export class HostService {
  readonly #api = inject(ApiService);
  /** null while the page does not know yet. */
  readonly signedIn = signal<boolean | null>(null);
  readonly room = signal<Room | null>(null);
  readonly note = signal('');
  readonly hands = signal<readonly Person[]>([]);
  readonly onStage = signal<readonly Person[]>([]);
  readonly whip = signal<Whip | null>(null);
  readonly #version = signal(0);
  readonly stage = computed(() => {
    this.#version();
    const room = this.room();
    return room ? stageOf(room, ['host', 'studio']) : { tiles: [], moderationPaused: false };
  });
  readonly live = computed(() => {
    this.#version();
    return (this.room()?.localParticipant.publications.size ?? 0) > 0;
  });
  /** Identities in the room, to mark guests whose page is still joining. */
  readonly inRoom = computed(() => {
    this.#version();
    return new Set([...(this.room()?.remoteParticipants.values() ?? [])].map((p) => p.identity));
  });
  readonly playbackBlocked = computed(() => {
    this.#version();
    return (this.room()?.playbackBlockedElements.length ?? 0) > 0;
  });
  #session = 0;
  #destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#destroyed = true;
      ++this.#session;
      void this.room()?.disconnect();
    });
  }

  #refresh = () => this.#version.update((n) => n + 1);

  #getToken = async (): Promise<string> => {
    const res = await this.#api.post<{ token: string }>('/api/host/token');
    if (!res.ok || !res.body.token) throw new Error(res.body.error);
    return res.body.token;
  };

  /** Called once by the page: a 401 from the stage list means "not signed in". */
  start(): void {
    void this.#watchStage(true);
  }

  async signIn(passcode: string): Promise<string> {
    const res = await this.#api.post('/api/host/sign-in', { passcode });
    if (!res.ok) return res.body.error ?? '';
    this.note.set('');
    void this.#watchStage(false);
    return '';
  }

  async signOut(): Promise<void> {
    await this.#api.post('/api/host/sign-out');
    ++this.#session;
    this.whip.set(null);
    this.signedIn.set(false);
    const room = this.room();
    this.room.set(null);
    await room?.disconnect();
  }

  // Raised hands and the stage, every 2 seconds, for as long as the host is
  // signed in. The first answer also joins the room.
  async #watchStage(first: boolean): Promise<void> {
    const session = ++this.#session;
    while (session === this.#session && !this.#destroyed) {
      const res = await this.#api.post<{ hands: Person[]; stage: Person[] }>('/api/host/stage').catch(() => null);
      if (session !== this.#session) return;
      if (res?.status === 401) return this.signedIn.set(false);
      if (res && !res.ok && first && this.signedIn() === null) {
        // A missing setting, for example: say what the server said.
        this.note.set(res.body.error ?? '');
        return this.signedIn.set(false);
      }
      if (res?.ok) {
        if (this.signedIn() !== true) {
          this.signedIn.set(true);
          void this.#join(session);
        }
        this.hands.set(res.body.hands ?? []);
        this.onStage.set(res.body.stage ?? []);
      }
      await sleep(2000);
    }
  }

  // Joins the room as soon as the host is signed in: to see the guests, and to
  // go live with the camera.
  async #join(session: number): Promise<void> {
    try {
      const room = await Room.connect(await this.#getToken(), { getToken: this.#getToken });
      if (session !== this.#session) return void room.disconnect();
      watchRoom(room, this.#refresh);
      room.on('disconnected', ({ reason, error }) => {
        if (spendingLimit(error)) this.note.set(SPENDING_LIMIT_NOTE);
        else if (reason !== 'client_initiated') this.note.set(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}. Reload the page to join again.`);
        if (this.room() === room) this.room.set(null);
      });
      this.room.set(room);
    } catch (err) {
      if (session === this.#session) this.note.set(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
    }
  }

  async goLive(): Promise<void> {
    const room = this.room();
    if (!room) return;
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      this.note.set('');
    } catch (err) {
      this.note.set(`Camera or microphone: ${message(err)}`);
    }
    this.#refresh();
  }

  async stopCamera(): Promise<void> {
    const room = this.room();
    if (!room) return;
    await room.localParticipant.unpublish('camera');
    await room.localParticipant.unpublish('microphone');
    this.#refresh();
  }

  /** Bring on stage or Send back. */
  async act(path: '/api/host/bring' | '/api/host/send-back', viewer: string): Promise<void> {
    const res = await this.#api.post(path, { viewer });
    this.note.set(res.ok ? '' : (res.body.error ?? ''));
  }

  async showWhip(): Promise<void> {
    const res = await this.#api.post<Whip>('/api/host/whip');
    if (res.ok) this.whip.set(res.body as Whip);
    else this.note.set(res.body.error ?? '');
  }

  async resumePlayback(): Promise<void> {
    await this.room()?.resumePlayback();
    this.#refresh();
  }
}
