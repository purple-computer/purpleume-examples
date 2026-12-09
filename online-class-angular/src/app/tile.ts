// One participant's camera (or screen share), with their microphone when they
// are not you. `version` is the room's change counter: the participant object
// changes in place, so the tile recomputes when the counter moves.
import { Component, computed, input } from '@angular/core';
import type { LocalParticipant, Participant } from '@purpleume/rtc';

import { AttachTrackDirective } from './attach-track.directive';
import { concealed } from './class-room.service';

@Component({
  selector: 'app-tile',
  imports: [AttachTrackDirective],
  template: `
    <figure [attr.data-source]="source()" [attr.data-identity]="participant()?.identity">
      @if (view().video; as video) {
        <video [appAttachTrack]="video" playsinline muted></video>
      } @else {
        <div class="no-video"></div>
      }
      <!-- You do not hear yourself. -->
      @if (view().audio; as audio) {
        <audio [appAttachTrack]="audio"></audio>
      }
      <figcaption>{{ label() }}{{ view().caption }}</figcaption>
    </figure>
  `,
})
export class TileComponent {
  readonly participant = input<Participant | undefined>();
  readonly label = input.required<string>();
  readonly source = input<'camera' | 'screen'>('camera');
  readonly withAudio = input(true);
  readonly version = input(0);

  readonly view = computed(() => {
    this.version();
    const p = this.participant();
    const video = p?.getPublication(this.source());
    const microphone = p?.getPublication('microphone');
    // Your own microphone tells whether the server muted it.
    const mutedByServer = p?.isLocal === true && (p as LocalParticipant).getPublication('microphone')?.mutedByServer === true;
    const muted = mutedByServer ? ' (muted by the teacher)' : microphone?.muted ? ' (muted)' : '';
    return {
      video: video?.track && !video.muted ? video.track : undefined,
      audio: this.withAudio() && p && !p.isLocal ? microphone?.track : undefined,
      caption: muted + concealed(video, p?.isLocal ?? false),
    };
  });
}
