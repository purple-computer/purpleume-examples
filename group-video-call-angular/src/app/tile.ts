// One participant: the camera (or initials while it is off), the name, the
// connection quality dot, and a border while they speak.
import { Component, computed, input } from '@angular/core';

import { AttachTrackDirective } from './attach-track.directive';
import type { Tile } from './meeting.service';

@Component({
  selector: 'app-tile',
  imports: [AttachTrackDirective],
  host: { class: 'tile', '[class.speaking]': 'speaking()', '[attr.data-identity]': 'tile().identity', '[attr.data-speaking]': 'speaking() || null' },
  template: `
    @if (tile().camera) {
      <video [appAttachTrack]="tile().camera" [class.mirror]="tile().isLocal"></video>
    } @else {
      <div class="off">{{ initials() }}</div>
    }
    <span class="caption">
      <span class="quality" [attr.data-quality]="tile().quality" [title]="'Connection: ' + tile().quality"></span>
      {{ tile().name }}{{ tile().micMuted ? ' (muted)' : '' }}
    </span>
  `,
})
export class TileComponent {
  readonly tile = input.required<Tile>();
  readonly speaking = input(false);
  readonly initials = computed(() =>
    this.tile()
      .name.split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join(''),
  );
}
