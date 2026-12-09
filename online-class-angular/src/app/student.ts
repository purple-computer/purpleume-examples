// The student's view: watching the class, raising a hand, and joining again
// with a new token when the teacher allows or stops them speaking.
import { Component, afterNextRender, computed, effect, inject, input, output, signal } from '@angular/core';

import { ChatComponent } from './chat';
import { ClassRoomService, MUTED_BY_TEACHER, message, spendingLimit } from './class-room.service';
import { TileComponent } from './tile';

type Phase = 'connecting' | 'in-class' | 'stopped';

const TEACHER = 'teacher';
const SPENDING_LIMIT_NOTE = 'The class is not available right now: this site reached its monthly spending limit. Try again later.';

@Component({
  selector: 'app-student',
  imports: [ChatComponent, TileComponent],
  providers: [ClassRoomService],
  template: `
    <p role="status" class="status">
      {{ status() }}
      @if (cls.note()) {
        <span class="note"> {{ cls.note() }}</span>
      }
    </p>

    <div class="controls">
      @if (phase() === 'in-class' && !canSpeak()) {
        <button id="hand" (click)="raiseHand(!hand())">{{ hand() ? 'Lower hand' : 'Raise hand' }}</button>
      }
      @if (phase() === 'in-class' && canSpeak()) {
        <button id="mute" (click)="cls.toggleMicrophone()" [disabled]="mutedByTeacher()">
          {{ mutedByTeacher() ? 'Muted by the teacher' : micMuted() ? 'Unmute' : 'Mute' }}
        </button>
      }
      @if (phase() === 'stopped') {
        <button (click)="join('')">Join again</button>
      }
      <button id="leave" (click)="leave()">Leave</button>
      @if (playbackBlocked()) {
        <!-- Some browsers do not play sound until the user clicks something. -->
        <button (click)="cls.resumePlayback()">Play sound</button>
      }
    </div>

    @if (cls.moderationPaused()) {
      <p role="status" class="paused">Moderation is paused, so video in this class is not being checked right now.</p>
    }

    <div class="stage">
      <div class="main">
        @if (screenShared()) {
          <app-tile [participant]="teacher()" label="Teacher's screen" source="screen" [withAudio]="false" [version]="cls.version()" />
        } @else {
          <app-tile [participant]="teacher()" label="Teacher" [version]="cls.version()" />
        }
      </div>
      <div class="side">
        @if (screenShared()) {
          <app-tile [participant]="teacher()" label="Teacher" [version]="cls.version()" />
        }
        @if (canSpeak()) {
          <app-tile [participant]="cls.room()?.localParticipant" label="You" [version]="cls.version()" />
        }
        @for (p of others(); track p.identity) {
          <app-tile [participant]="p" [label]="p.name ?? 'A student'" [version]="cls.version()" />
        }
      </div>
    </div>

    @if (cls.room()) {
      <app-chat [lines]="cls.lines()" [canSend]="canChat()" (send)="cls.sendChat($event)" />
    }
  `,
})
export class StudentComponent {
  readonly cls = inject(ClassRoomService);
  readonly name = input.required<string>();
  readonly left = output<string>();

  readonly phase = signal<Phase>('connecting');
  readonly hand = signal(false);
  // Every join and leave gets a new number. Work started for an older number
  // stops as soon as it notices.
  #generation = 0;

  readonly #now = <T,>(read: () => T) =>
    computed(() => {
      this.cls.version();
      return read();
    });
  readonly teacher = this.#now(() => this.cls.room()?.remoteParticipants.get(TEACHER));
  readonly canSpeak = this.#now(() => this.cls.room()?.localParticipant.permissions.canPublish ?? false);
  readonly micMuted = this.#now(() => this.cls.room()?.localParticipant.getPublication('microphone')?.muted ?? false);
  // The teacher pressed Stop speaking: the server muted the microphone, and
  // the page is about to join again without the right to publish.
  readonly mutedByTeacher = this.#now(() => this.cls.room()?.localParticipant.getPublication('microphone')?.mutedByServer ?? false);
  readonly screenShared = this.#now(() => Boolean(this.teacher()?.getPublication('screen')));
  readonly others = this.#now(() => {
    const room = this.cls.room();
    return room ? [...room.remoteParticipants.values()].filter((p) => p.identity !== TEACHER && p.publications.size > 0) : [];
  });
  readonly playbackBlocked = this.#now(() => (this.cls.room()?.playbackBlockedElements.length ?? 0) > 0);
  readonly canChat = this.#now(() => {
    const room = this.cls.room();
    return room?.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;
  });
  readonly status = this.#now(() => {
    switch (this.phase()) {
      case 'connecting':
        return 'Connecting...';
      case 'in-class':
        return this.cls.room()?.state === 'reconnecting' ? 'Reconnecting...' : this.teacher() ? `In class as ${this.name()}.` : 'Waiting for the teacher...';
      default:
        return 'Not connected.';
    }
  });

  constructor() {
    effect(() => {
      if (!this.mutedByTeacher() && this.cls.note() === MUTED_BY_TEACHER) this.cls.note.set('');
    });
    afterNextRender(() => void this.join(''));
  }

  /**
   * Joins the class with a new token. The token says whether this student may
   * publish: to start or stop speaking, the page joins again.
   */
  async join(why: string): Promise<void> {
    const gen = ++this.#generation;
    await this.cls.hangUp();
    this.phase.set('connecting');
    this.cls.note.set(why);

    let room;
    try {
      room = await this.cls.connect(() => gen === this.#generation);
    } catch (err) {
      if (gen !== this.#generation) return;
      this.phase.set('stopped');
      if (spendingLimit(err)) return this.cls.note.set(SPENDING_LIMIT_NOTE);
      const text = message(err);
      if (text.includes('has ended')) return this.left.emit('The class has ended.');
      return this.cls.note.set(`Could not connect: ${text}`);
    }
    if (!room) return;
    this.hand.set(false);

    room.on('message', ({ payload, topic, from, participant }) => {
      if (topic === 'speak') {
        // Only the server may say this; it sends without `from`. The token is
        // what really decides: a page that rejoins without permission gets a
        // token without the publish grant.
        if (!from) void this.join(speakNote(payload));
        return;
      }
      if (topic === 'chat' && from) {
        const who = from.identity === TEACHER ? 'Teacher' : (participant?.name ?? 'A student');
        this.cls.addLine({ who, text: payload, mine: false });
      }
    });
    let messagesWereOpen = room.messagesState === 'open';
    room.on('messagesState', ({ state }) => {
      // Messages that arrive while they reconnect are lost. Ask the server
      // whether the teacher changed anything meanwhile.
      if (state === 'open' && messagesWereOpen) void this.#checkPermission(gen);
      if (state === 'open') messagesWereOpen = true;
    });
    room.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      this.cls.room.set(null);
      if (reason === 'room_closed') return this.left.emit('The class has ended.');
      this.phase.set('stopped');
      if (spendingLimit(error)) return this.cls.note.set(SPENDING_LIMIT_NOTE);
      if (reason === 'kicked') return this.cls.note.set('You were removed from the class.');
      if (reason === 'replaced') return this.cls.note.set('You opened the class in another window.');
      this.cls.note.set(`Disconnected: ${reason}.`);
    });

    this.phase.set('in-class');
    if (room.localParticipant.permissions.canPublish) {
      try {
        await room.localParticipant.publishCamera();
        await room.localParticipant.publishMicrophone();
      } catch (err) {
        if (gen === this.#generation) this.cls.note.set(`Camera or microphone: ${message(err)}`);
      }
      this.cls.refresh();
    }
  }

  async #checkPermission(gen: number): Promise<void> {
    const me = await fetch('/api/me').then((r) => (r.ok ? (r.json() as Promise<{ role: string | null; allowed?: boolean }>) : null));
    if (gen !== this.#generation || me?.role !== 'student') return;
    const canPublish = this.cls.room()?.localParticipant.permissions.canPublish ?? false;
    if (me.allowed !== canPublish) void this.join(speakNote(JSON.stringify({ allowed: me.allowed })));
  }

  async raiseHand(raised: boolean): Promise<void> {
    try {
      await this.cls.send(JSON.stringify({ raised }), { topic: 'hand', to: TEACHER });
      this.hand.set(raised);
    } catch (err) {
      this.cls.note.set(`The teacher did not get it: ${message(err)}`);
    }
  }

  async leave(): Promise<void> {
    ++this.#generation;
    await this.cls.hangUp();
    await this.cls.post('/api/leave').catch(() => {});
    this.left.emit('You left the class.');
  }
}

function speakNote(payload: string): string {
  try {
    return JSON.parse(payload).allowed === true ? 'The teacher let you speak.' : 'The teacher stopped you speaking.';
  } catch {
    return '';
  }
}
