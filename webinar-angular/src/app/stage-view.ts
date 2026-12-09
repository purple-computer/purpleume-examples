// /stage: the presenter's page. Camera and microphone start on joining;
// Share slides publishes a screen; questions arrive here to approve.
import { Component, inject } from '@angular/core';

import { EventRoomService } from './event-room.service';
import { QuestionListComponent } from './question-list';
import { StagePanelComponent } from './stage-panel';
import { StatusLineComponent } from './status-line';

@Component({
  selector: 'app-stage-view',
  imports: [StagePanelComponent, QuestionListComponent, StatusLineComponent],
  providers: [EventRoomService],
  template: `
    <app-status-line />
    @if (room.state() === 'connected' || room.state() === 'reconnecting') {
      <div class="controls">
        <button id="slides" (click)="room.toggleSlides()">{{ room.sharing() ? 'Stop sharing' : 'Share slides' }}</button>
        <a href="/report" target="_blank">Attendance report</a>
        <button class="secondary" (click)="room.leave()">Leave</button>
      </div>
      <div class="event">
        <app-stage-panel />
        <aside class="qa">
          <app-question-list />
          <h3>Waiting for approval</h3>
          <ul id="incoming">
            @for (q of room.incoming(); track q.key) {
              <li>
                <b>{{ q.asker }}:</b> {{ q.text }}
                <button (click)="room.approve(q)">Approve</button>
                <button class="secondary" (click)="room.dismiss(q.key)">Dismiss</button>
              </li>
            } @empty {
              <li class="wait">No questions yet.</li>
            }
          </ul>
        </aside>
      </div>
    }
  `,
})
export class StageViewComponent {
  readonly room = inject(EventRoomService);
  constructor() {
    void this.room.join('presenter');
  }
}
