import { Component, afterNextRender, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { AttachTrackDirective } from './attach-track.directive';
import { savedName } from './profile';
import { RoomService } from './room.service';

@Component({
  selector: 'app-call',
  imports: [AttachTrackDirective, RouterLink],
  // One RoomService per call view, destroyed with it.
  providers: [RoomService],
  template: `
    @if (call.state() !== 'disconnected') {
      <div class="controls">
        <button id="mute" type="button" [disabled]="!call.connected()" (click)="call.toggleMicrophone()">{{ call.micMuted() ? 'Unmute' : 'Mute' }}</button>
        <button id="camera" type="button" [disabled]="!call.connected()" (click)="call.toggleCamera()">{{ call.cameraOff() ? 'Camera on' : 'Camera off' }}</button>
        <button id="leave" type="button" class="secondary" (click)="leave()">Leave</button>
      </div>
    }
    @switch (call.state()) {
      @case ('reconnecting') { <p class="banner">Reconnecting...</p> }
      @case ('connecting') { <p class="status">Connecting to {{ room() }}...</p> }
      @case ('connected') { <p class="status">In room {{ room() }}</p> }
      @case ('disconnected') {
        <p class="status">Left the room: {{ call.leftReason() || 'not connected' }}. <a [routerLink]="['/']" [queryParams]="{ room: room() }">Join again</a></p>
      }
    }
    @if (call.error()) {
      <p class="error">{{ call.error() }}</p>
    }
    <div class="grid">
      @for (tile of call.tiles(); track tile.identity) {
        <div class="tile" [class.muted]="tile.micMuted" [attr.data-identity]="tile.identity">
          <video [appAttachTrack]="tile.camera"></video>
          @if (!tile.isLocal) {
            <audio [appAttachTrack]="tile.microphone" hidden></audio>
          }
          <span class="name">{{ tile.name }}</span>
        </div>
      }
    </div>
  `,
})
export class CallComponent {
  readonly call = inject(RoomService);
  readonly #router = inject(Router);
  /** The :room route parameter, bound by withComponentInputBinding(). */
  readonly room = input.required<string>();

  constructor() {
    // Browser-only work after the first render: with server rendering added
    // later, this never runs on the server.
    afterNextRender(() => {
      const name = savedName();
      if (!name) void this.#router.navigate(['/'], { queryParams: { room: this.room() } });
      else void this.call.join(this.room(), name);
    });
  }

  async leave(): Promise<void> {
    await this.call.leave();
    await this.#router.navigate(['/'], { queryParams: { room: this.room() } });
  }
}
