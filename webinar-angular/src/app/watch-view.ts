// /watch: the attendee's page. It receives the stage, sends questions to the
// presenters, and upvotes approved ones. The token cannot publish.
import { Component, inject } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';

import { EventRoomService } from './event-room.service';
import { MAX_QUESTION } from './qa';
import { QuestionListComponent } from './question-list';
import { StagePanelComponent } from './stage-panel';
import { StatusLineComponent } from './status-line';

@Component({
  selector: 'app-watch-view',
  imports: [ReactiveFormsModule, StagePanelComponent, QuestionListComponent, StatusLineComponent],
  providers: [EventRoomService],
  template: `
    <app-status-line />
    @if (room.state() === 'connected' || room.state() === 'reconnecting') {
      <div class="controls">
        @if (room.playbackBlocked()) {
          <button (click)="room.resumePlayback()">Play sound</button>
        }
        <button class="secondary" (click)="room.leave()">Leave</button>
      </div>
      <div class="event">
        <app-stage-panel />
        <aside class="qa">
          <app-question-list [canVote]="true" />
          <form id="ask" [formGroup]="askForm" (ngSubmit)="ask()">
            <input formControlName="question" [attr.maxlength]="max" placeholder="Ask the presenters a question" aria-label="Question" />
            <button [disabled]="askForm.invalid || !room.canAsk()">Ask</button>
          </form>
        </aside>
      </div>
    }
  `,
})
export class WatchViewComponent {
  readonly room = inject(EventRoomService);
  readonly max = MAX_QUESTION;
  readonly askForm = new FormGroup({
    question: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(MAX_QUESTION), Validators.pattern(/\S/)] }),
  });

  constructor() {
    void this.room.join('attendee');
  }

  async ask(): Promise<void> {
    const text = this.askForm.controls.question.value.trim();
    if (!text) return;
    if (await this.room.ask(text)) this.askForm.reset();
  }
}
