// One side of the call. purpleUMe blurs or blacks out flagged video by
// itself; the caption only says so.
import { Component, input } from '@angular/core';

import { AttachTrackDirective } from './attach-track.directive';
import type { TileState } from './chat.service';

@Component({
  selector: 'app-tile',
  imports: [AttachTrackDirective],
  template: `
    <figure [attr.data-flagged]="tile().flagged || null">
      @if (tile().video) {
        <video [appAttachTrack]="tile().video" playsinline muted></video>
      } @else {
        <div class="no-video"></div>
      }
      @if (tile().audio) {
        <audio [appAttachTrack]="tile().audio"></audio>
      }
      <figcaption>
        {{ label() }}
        @if (tile().flagged) {
          {{ local() ? ' - your video is hidden by moderation' : ' - hidden by moderation' }}
        }
      </figcaption>
    </figure>
  `,
})
export class TileComponent {
  readonly tile = input.required<TileState>();
  readonly label = input.required<string>();
  readonly local = input(false);
}
