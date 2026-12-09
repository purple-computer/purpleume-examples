import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { EventRoomService } from './event-room.service';

@Component({
  selector: 'app-status-line',
  imports: [RouterLink],
  template: `
    <p class="status" role="status" id="status">
      @switch (room.state()) {
        @case ('connecting') { Connecting... }
        @case ('reconnecting') { Reconnecting... }
        @case ('connected') { Live · {{ room.people() }} in the room }
        @case ('disconnected') { You left the webinar{{ room.leftReason() ? ' (' + room.leftReason() + ')' : '' }}. <a routerLink="/">Back</a> }
      }
      @if (room.note()) {
        <span class="note"> {{ room.note() }}</span>
      }
    </p>
    @if (room.error()) {
      <p class="error" role="alert">{{ room.error() }}</p>
    }
  `,
})
export class StatusLineComponent {
  readonly room = inject(EventRoomService);
}
