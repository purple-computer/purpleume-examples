// The teacher's view: camera, microphone and screen share, the list of
// students with Allow to speak, and the chat.
import { Component, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import type { RemoteParticipant } from '@purpleume/rtc';

import { ChatComponent } from './chat';
import { ClassRoomService, message, spendingLimit } from './class-room.service';
import { TileComponent } from './tile';

type Phase = 'connecting' | 'live' | 'stopped';

const SPENDING_LIMIT_NOTE =
  'The class was closed because your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.';

@Component({
  selector: 'app-teacher',
  imports: [ChatComponent, TileComponent],
  providers: [ClassRoomService],
  template: `
    <p class="code">
      Class code <b data-testid="class-code">{{ code() }}</b>. Students join at <a [href]="link()">{{ link() }}</a>
    </p>
    <p role="status" class="status">
      {{ status() }}
      @if (cls.note()) {
        <span class="note"> {{ cls.note() }}</span>
      }
    </p>

    <div class="controls">
      @if (phase() === 'live') {
        @if (sharing()) {
          <button id="share" (click)="stopSharing()">Stop sharing</button>
        } @else {
          <!-- From the click handler: browsers open the picker only for a user action. -->
          <button id="share" (click)="shareScreen()">Share screen</button>
        }
        <button id="mute" (click)="cls.toggleMicrophone()">{{ micMuted() ? 'Unmute' : 'Mute' }}</button>
      }
      @if (phase() === 'stopped') {
        <button (click)="join()">Join again</button>
      }
      <button id="end" (click)="endClass()">End class</button>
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
        @if (sharing()) {
          <app-tile [participant]="me()" label="Your screen" source="screen" [version]="cls.version()" />
        } @else {
          <app-tile [participant]="me()" label="You" [version]="cls.version()" />
        }
      </div>
      <div class="side">
        @if (sharing()) {
          <app-tile [participant]="me()" label="You" [version]="cls.version()" />
        }
        @for (s of speakers(); track s.identity) {
          <app-tile [participant]="s" [label]="s.name ?? 'A student'" [version]="cls.version()" />
        }
      </div>
    </div>

    <section class="students" aria-label="Students">
      <h2>Students</h2>
      @if (students().length === 0) {
        <p class="note">Nobody has joined yet. Give the students the class code.</p>
      }
      <ul>
        @for (s of students(); track s.identity) {
          <li [attr.data-identity]="s.identity">
            {{ s.name ?? 'A student' }}
            @if (hands().has(s.identity)) {
              <span class="hand"> raised a hand</span>
            }
            @if (s.publications.size > 0 || pending().has(s.identity)) {
              <button (click)="setSpeaking(s, false)">Stop speaking</button>
            } @else {
              <button (click)="setSpeaking(s, true)">Allow to speak</button>
            }
          </li>
        }
      </ul>
    </section>

    @if (cls.room(); as room) {
      <app-chat [lines]="cls.lines()" [canSend]="canChat()" (send)="cls.sendChat($event)" />
    }
  `,
})
export class TeacherComponent {
  readonly cls = inject(ClassRoomService);
  readonly code = input.required<string>();
  readonly ended = output<string>();

  readonly phase = signal<Phase>('connecting');
  readonly hands = signal<ReadonlySet<string>>(new Set());
  // Students the teacher has just allowed, until their page has joined again
  // and published.
  readonly pending = signal<ReadonlySet<string>>(new Set());
  // Every join and the end of the class get a new number. A join that
  // finishes after a newer one started leaves again at once.
  #generation = 0;

  readonly link = computed(() => `${location.origin}/?code=${this.code()}`);
  readonly me = computed(() => this.cls.room()?.localParticipant);
  readonly students = computed((): RemoteParticipant[] => {
    this.cls.version();
    const room = this.cls.room();
    return room ? [...room.remoteParticipants.values()] : [];
  });
  readonly speakers = computed(() => this.students().filter((s) => s.publications.size > 0));
  readonly sharing = computed(() => {
    this.cls.version();
    return Boolean(this.me()?.getPublication('screen'));
  });
  readonly micMuted = computed(() => {
    this.cls.version();
    return this.me()?.getPublication('microphone')?.muted ?? false;
  });
  readonly playbackBlocked = computed(() => {
    this.cls.version();
    return (this.cls.room()?.playbackBlockedElements.length ?? 0) > 0;
  });
  readonly canChat = computed(() => {
    this.cls.version();
    const room = this.cls.room();
    return room?.messagesState === 'open' && room.localParticipant.permissions.canSendMessages;
  });
  readonly status = computed(() => {
    this.cls.version();
    const n = this.students().length;
    switch (this.phase()) {
      case 'connecting':
        return 'Connecting...';
      case 'live':
        return this.cls.room()?.state === 'reconnecting' ? 'Reconnecting...' : `Live. ${n} student${n === 1 ? '' : 's'} in class.`;
      default:
        return 'Not connected.';
    }
  });

  constructor() {
    // Browser-only work after the first render.
    afterNextRender(() => void this.join());
  }

  async join(): Promise<void> {
    const gen = ++this.#generation;
    this.phase.set('connecting');
    this.cls.note.set('');
    let room;
    try {
      room = await this.cls.connect(() => gen === this.#generation);
    } catch (err) {
      if (gen !== this.#generation) return;
      this.phase.set('stopped');
      this.cls.note.set(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
      return;
    }
    if (!room) return;
    room.on('participantLeft', ({ participant }) => {
      this.hands.update((h) => setIn(h, participant.identity, false));
      this.pending.update((p) => setIn(p, participant.identity, false));
    });
    room.on('trackPublished', ({ participant }) => this.pending.update((p) => setIn(p, participant.identity, false)));
    room.on('message', ({ payload, topic, from, participant }) => {
      if (!from) return;
      if (topic === 'chat') this.cls.addLine({ who: participant?.name ?? 'A student', text: payload, mine: false });
      if (topic === 'hand') {
        let raised = false;
        try {
          raised = JSON.parse(payload).raised === true;
        } catch {
          // Not ours: ignore it.
        }
        this.hands.update((h) => setIn(h, from.identity, raised));
      }
    });
    room.on('disconnected', ({ reason, error }) => {
      if (gen !== this.#generation) return;
      this.cls.room.set(null);
      this.phase.set('stopped');
      if (spendingLimit(error)) this.cls.note.set(SPENDING_LIMIT_NOTE);
      else this.cls.note.set(reason === 'replaced' ? 'You opened the class in another window.' : `Disconnected: ${reason}.`);
    });
    this.phase.set('live');
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (err) {
      if (gen === this.#generation) this.cls.note.set(`Camera or microphone: ${message(err)}`);
    }
    this.cls.refresh();
  }

  async shareScreen(): Promise<void> {
    try {
      await this.cls.room()?.localParticipant.publishScreen({ contentHint: 'detail' });
    } catch (err) {
      this.cls.note.set(`Screen share: ${message(err)}`);
    }
    this.cls.refresh();
  }

  async stopSharing(): Promise<void> {
    await this.cls.room()?.localParticipant.unpublish('screen');
    this.cls.refresh();
  }

  async setSpeaking(student: RemoteParticipant, allowed: boolean): Promise<void> {
    try {
      const answer = await this.cls.post<{ delivered: boolean }>('/api/speak', { identity: student.identity, allowed });
      this.hands.update((h) => setIn(h, student.identity, false));
      this.pending.update((p) => setIn(p, student.identity, allowed));
      this.cls.note.set(answer.delivered ? '' : `${student.name ?? 'The student'} did not get the message. Try again in a moment.`);
    } catch (err) {
      this.cls.note.set(message(err));
    }
  }

  async endClass(): Promise<void> {
    ++this.#generation;
    await this.cls.post('/api/end').catch(() => {});
    await this.cls.hangUp();
    this.ended.emit('You ended the class.');
  }
}

function setIn(set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}
