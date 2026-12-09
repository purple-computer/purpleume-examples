// /m/:id: the lobby, then the call. One MeetingService per meeting view,
// destroyed with it, so leaving the page leaves the room.
import { Component, computed, inject, input, signal } from '@angular/core';

import { AttachTrackDirective } from './attach-track.directive';
import { columns, pageCount, pageOf } from './layout';
import { LobbyComponent } from './lobby';
import { MeetingService, type Devices } from './meeting.service';
import { TileComponent } from './tile';

@Component({
  selector: 'app-meeting',
  imports: [AttachTrackDirective, LobbyComponent, TileComponent],
  providers: [MeetingService],
  template: `
    @if (!meeting.inCall() && meeting.state() !== 'connecting') {
      <app-lobby [meetingId]="id()" [note]="meeting.leftReason()" (joined)="join($event)" />
    } @else if (meeting.state() === 'connecting') {
      <p class="status" role="status">Joining...</p>
    } @else {
      @if (meeting.state() === 'reconnecting') {
        <p class="banner" role="status">Connection lost. Reconnecting...</p>
      }
      @if (meeting.screen(); as shared) {
        <!-- Presenter layout: the shared screen large, every camera in a strip. -->
        <div class="presenter">
          <figure class="stage" data-source="screen" [attr.data-identity]="shared.identity">
            <video [appAttachTrack]="shared.track"></video>
            <figcaption>{{ shared.isLocal ? 'Your screen' : shared.name + "'s screen" }}</figcaption>
          </figure>
          <div class="strip">
            @for (tile of meeting.tiles(); track tile.identity) {
              <app-tile [tile]="tile" [speaking]="tile.identity === meeting.speaker()" />
            }
          </div>
        </div>
      } @else {
        <div class="grid" [style.grid-template-columns]="'repeat(' + gridColumns() + ', 1fr)'">
          @for (tile of grid().items; track tile.identity) {
            <app-tile [tile]="tile" [speaking]="tile.identity === meeting.speaker()" />
          }
        </div>
        @if (pages() > 1) {
          <p class="pages">
            <button type="button" (click)="page.set(grid().page - 1)" [disabled]="grid().page === 0">Previous</button>
            Page {{ grid().page + 1 }} of {{ pages() }}
            <button type="button" (click)="page.set(grid().page + 1)" [disabled]="grid().page === pages() - 1">Next</button>
          </p>
        }
      }
      <!-- Everyone's sound, whatever page of the grid they are on. -->
      @for (tile of meeting.tiles(); track tile.identity) {
        @if (!tile.isLocal) {
          <audio [appAttachTrack]="tile.microphone" hidden></audio>
        }
      }
      <div class="controls">
        <button id="mute" type="button" (click)="meeting.toggleMicrophone()">{{ meeting.micMuted() ? 'Unmute' : 'Mute' }}</button>
        <button id="camera" type="button" (click)="meeting.toggleCamera()">{{ meeting.cameraOn() ? 'Stop camera' : 'Start camera' }}</button>
        <!-- The browser opens its screen picker only from a click. -->
        <button id="share" type="button" [disabled]="meeting.othersShare()" (click)="meeting.toggleScreen()">
          {{ meeting.sharing() ? 'Stop sharing' : 'Share screen' }}
        </button>
        <select aria-label="Camera" (change)="pick('camera', $event)">
          <option value="" selected disabled>Camera</option>
          @for (d of meeting.cameras(); track d.deviceId; let i = $index) {
            <option [value]="d.deviceId">{{ d.label || 'Camera ' + (i + 1) }}</option>
          }
        </select>
        <select aria-label="Microphone" (change)="pick('microphone', $event)">
          <option value="" selected disabled>Microphone</option>
          @for (d of meeting.microphones(); track d.deviceId; let i = $index) {
            <option [value]="d.deviceId">{{ d.label || 'Microphone ' + (i + 1) }}</option>
          }
        </select>
        <button id="leave" type="button" class="secondary" (click)="meeting.leave()">Leave</button>
      </div>
      @if (meeting.note()) {
        <p class="error" role="alert">{{ meeting.note() }}</p>
      }
    }
  `,
})
export class MeetingComponent {
  readonly meeting = inject(MeetingService);
  /** The :id route parameter, bound by withComponentInputBinding(). */
  readonly id = input.required<string>();
  readonly page = signal(0);
  readonly grid = computed(() => pageOf(this.meeting.tiles(), this.page()));
  readonly gridColumns = computed(() => columns(this.grid().items.length));
  readonly pages = computed(() => pageCount(this.meeting.tiles().length));

  join(devices: Devices): void {
    void this.meeting.join(this.id(), devices);
  }

  pick(source: 'camera' | 'microphone', event: Event): void {
    const deviceId = (event.target as HTMLSelectElement).value;
    if (deviceId) void this.meeting.switchDevice(source, deviceId);
  }
}
