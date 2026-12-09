// The two-person call: both videos, Mute, Camera off and Leave, and a banner
// while the SDK reconnects. It reads the CallService of the visit view that
// contains it.
import { Component, inject } from '@angular/core';

import { AttachTrackDirective } from './attach-track.directive';
import { CallService } from './call.service';

@Component({
  selector: 'app-call-view',
  imports: [AttachTrackDirective],
  template: `
    @if (call.state() === 'reconnecting') {
      <p class="banner" role="status">Connection lost. Reconnecting...</p>
    }
    @if (call.state() === 'connecting') {
      <p class="status" role="status">Connecting...</p>
    }
    <div class="visit">
      @for (tile of call.tiles(); track tile.identity) {
        <figure class="tile" [class.self]="tile.isLocal" [attr.data-identity]="tile.identity">
          @if (tile.camera) {
            <video [appAttachTrack]="tile.camera" [class.mirror]="tile.isLocal"></video>
          } @else {
            <div class="off">Camera off</div>
          }
          @if (tile.microphone) {
            <audio [appAttachTrack]="tile.microphone" hidden></audio>
          }
          <figcaption>
            <span class="quality" [attr.data-quality]="tile.quality" [title]="'Connection: ' + tile.quality"></span>
            {{ tile.name }}{{ tile.micMuted ? ' (muted)' : '' }}
          </figcaption>
        </figure>
      }
      @if (call.connected() && call.tiles().length === 1) {
        <p class="status waiting-other">Waiting for the other person to join...</p>
      }
    </div>
    <div class="controls">
      <button id="mute" type="button" [disabled]="!call.connected()" (click)="call.toggleMicrophone()">{{ call.micMuted() ? 'Unmute' : 'Mute' }}</button>
      <button id="camera" type="button" [disabled]="!call.connected()" (click)="call.toggleCamera()">{{ call.cameraOff() ? 'Camera on' : 'Camera off' }}</button>
      <ng-content />
    </div>
    @if (call.error()) {
      <p class="error" role="alert">{{ call.error() }}</p>
    }
  `,
})
export class CallViewComponent {
  readonly call = inject(CallService);
}
