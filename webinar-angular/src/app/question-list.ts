// The approved questions, most votes first. Attendees upvote; the count is
// kept on the server, one vote per person.
import { Component, inject, input } from '@angular/core';

import { EventRoomService } from './event-room.service';

@Component({
  selector: 'app-question-list',
  template: `
    <h2>Questions</h2>
    <ol id="on-stage">
      @for (q of room.onStage(); track q.key) {
        <!-- Interpolation renders the text as text: no HTML from another browser runs. -->
        <li>
          <b>{{ q.asker }}:</b> {{ q.text }} <span class="votes">{{ q.votes }} votes</span>
          @if (canVote()) {
            <button class="secondary" (click)="room.upvote(q.key)">Upvote</button>
          }
        </li>
      } @empty {
        <li class="wait">No questions on stage yet.</li>
      }
    </ol>
  `,
})
export class QuestionListComponent {
  readonly room = inject(EventRoomService);
  readonly canVote = input(false);
}
