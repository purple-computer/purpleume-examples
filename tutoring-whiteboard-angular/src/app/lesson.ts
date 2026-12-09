import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { AttachTrackDirective } from './attach-track.directive';
import { linkFromFragment, pageLink } from './lesson-api';
import { LessonRoomService } from './lesson-room.service';
import { WhiteboardComponent } from './whiteboard';

@Component({
  selector: 'app-lesson',
  imports: [AttachTrackDirective, FormsModule, RouterLink, WhiteboardComponent],
  // One LessonRoomService per lesson view, destroyed with it (which leaves the room).
  providers: [LessonRoomService],
  template: `
    @switch (lesson.state()) {
      @case ('idle') {
        @if (studentLink) {
          <p>Send this link to the student: <input id="student-link" class="wide" readonly [value]="studentLink" (focus)="select($event)" /></p>
        }
        <form (ngSubmit)="join()">
          <label>Your name <input id="name" name="name" [(ngModel)]="name" required maxlength="40" autocomplete="nickname" /></label>
          <button id="join">Join the lesson</button>
        </form>
      }
      @case ('connecting') { <p class="status" id="status">Joining the lesson...</p> }
      @case ('disconnected') {
        <p class="status" id="status">Left the lesson: {{ lesson.leftReason() || 'not connected' }}. <a [routerLink]="['/']">Start page</a></p>
      }
      @default {
        <div class="lesson">
          <section class="people">
            @for (tile of lesson.tiles(); track tile.identity) {
              <figure class="tile" [attr.data-identity]="tile.identity">
                @if (tile.camera) {
                  <video [appAttachTrack]="tile.camera"></video>
                } @else {
                  <div class="off">Camera off</div>
                }
                @if (!tile.isLocal) {
                  <audio [appAttachTrack]="tile.microphone" hidden></audio>
                }
                <span class="name">{{ tile.name }}{{ tile.isLocal ? ' (you)' : '' }} · {{ tile.role }}</span>
              </figure>
            }
            <p class="controls">
              <button id="leave" type="button" class="secondary" (click)="lesson.leave()">Leave</button>
              <button id="mute" type="button" class="secondary" (click)="lesson.toggleMicrophone()">{{ lesson.micMuted() ? 'Unmute' : 'Mute' }}</button>
              @if (lesson.playbackBlocked()) {
                <button type="button" (click)="lesson.resumePlayback()">Play sound</button>
              }
            </p>
            <p class="status" id="status">
              {{ lesson.state() === 'reconnecting' ? 'Reconnecting: the board is read-only' : 'In the lesson as the ' + lesson.seat()?.role }}
            </p>
            @if (studentLink) {
              <p class="small">Student link: <input readonly [value]="studentLink" (focus)="select($event)" /></p>
            }
          </section>
          <app-whiteboard />
        </div>
      }
    }
    @if (lesson.error()) {
      <p class="error">{{ lesson.error() }}</p>
    }
  `,
})
export class LessonComponent {
  readonly lesson = inject(LessonRoomService);
  /** The guard has checked that the fragment holds a well-formed link. */
  readonly #link = linkFromFragment(inject(ActivatedRoute).snapshot.fragment)!;
  /** Set when this tutor has just opened the lesson (navigation state from the start page). */
  readonly studentLink = typeof history.state?.studentLink === 'string' ? pageLink(history.state.studentLink) : '';
  readonly name = signal('');

  join(): void {
    void this.lesson.join(this.#link, this.name().trim());
  }

  select(e: Event): void {
    (e.target as HTMLInputElement).select();
  }
}
