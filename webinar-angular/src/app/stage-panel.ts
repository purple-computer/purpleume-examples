// The stage everyone sees: the slides when a presenter shares them, and the
// presenters' cameras and voices.
import { Component, inject } from '@angular/core';

import { AttachTrackDirective } from './attach-track.directive';
import { EventRoomService } from './event-room.service';

@Component({
  selector: 'app-stage-panel',
  imports: [AttachTrackDirective],
  template: `
    <section class="stage">
      @if (room.slides(); as slides) {
        <figure class="slides"><video [appAttachTrack]="slides" playsinline muted data-source="screen"></video></figure>
      }
      <div class="cameras">
        @for (p of room.presenters(); track p.identity) {
          <figure class="tile" [attr.data-identity]="p.identity">
            @if (p.camera; as camera) {
              <video [appAttachTrack]="camera" playsinline muted data-source="camera"></video>
            } @else {
              <div class="off">Camera off</div>
            }
            @if (p.microphone; as mic) {
              <audio [appAttachTrack]="mic"></audio>
            }
            <figcaption class="name">{{ p.isLocal ? p.name + ' (you)' : p.name }}</figcaption>
          </figure>
        } @empty {
          <p class="wait">The presenters have not joined yet.</p>
        }
      </div>
    </section>
  `,
})
export class StagePanelComponent {
  readonly room = inject(EventRoomService);
}
