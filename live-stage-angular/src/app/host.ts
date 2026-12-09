// The host's page at /host: sign-in, going live, the OBS settings, raised
// hands and the stage.
import { Component, afterNextRender, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { HostService } from './host.service';
import { StageGridComponent } from './stage-view';

@Component({
  selector: 'app-host',
  imports: [FormsModule, StageGridComponent],
  providers: [HostService],
  template: `
    <h1>Live stage: host</h1>
    @if (host.signedIn() === null) {
      <p>Loading...</p>
    } @else if (!host.signedIn()) {
      @if (host.note()) {
        <p role="alert" class="error">{{ host.note() }}</p>
      }
      <form class="join" (ngSubmit)="signIn()">
        @if (signInError()) {
          <p role="alert" class="error">{{ signInError() }}</p>
        }
        <label>Host passcode <input id="passcode" name="passcode" type="password" [(ngModel)]="passcode" autocomplete="current-password" /></label>
        <button id="sign-in">Sign in</button>
      </form>
    } @else {
      <p role="status" class="status">
        @if (!host.room() && !host.note()) {
          Connecting...
        } @else if (host.room()) {
          {{ host.live() ? 'You are live.' : 'You are not live. Go live with the camera, or broadcast from OBS.' }}
        }
        @if (host.note()) {
          <span class="note"> {{ host.note() }}</span>
        }
      </p>
      <div class="controls">
        @if (host.room() && !host.live()) {
          <button id="go-live" type="button" (click)="host.goLive()">Go live with camera</button>
        }
        @if (host.room() && host.live()) {
          <button id="stop-camera" type="button" (click)="host.stopCamera()">Stop camera</button>
        }
        @if (!host.whip()) {
          <button id="obs" type="button" (click)="host.showWhip()">Broadcast from OBS</button>
        }
        @if (host.playbackBlocked()) {
          <button type="button" (click)="host.resumePlayback()">Play sound</button>
        }
        <button type="button" class="secondary" (click)="host.signOut()">Sign out</button>
      </div>
      @if (host.whip(); as whip) {
        <section class="whip" aria-label="OBS settings">
          <p>
            In OBS, open <b>Settings &gt; Stream</b>, choose the service <b>WHIP</b> and enter these. OBS can connect with this token for {{ whip.hours }} hours. Treat
            it like a password. Stop the camera here first: the page and OBS would both be on stage.
          </p>
          <label>Server <input id="whip-server" readonly [value]="whip.server" (focus)="select($event)" /></label>
          <label>Bearer Token <input id="whip-token" readonly type="password" [value]="whip.token" (focus)="select($event)" /></label>
        </section>
      }
      <div class="host">
        <div>
          @if (host.room()) {
            <app-stage-grid [stage]="host.stage()" empty="Nobody is on stage." />
          }
        </div>
        <aside>
          <h2>Raised hands</h2>
          @for (p of host.hands(); track p.id) {
            <ul class="people">
              <li [attr.data-viewer]="p.id">{{ p.name || 'Guest' }} <button type="button" class="bring" (click)="host.act('/api/host/bring', p.id)">Bring on stage</button></li>
            </ul>
          } @empty {
            <p class="note">None.</p>
          }
          <h2>On stage</h2>
          @for (p of host.onStage(); track p.id) {
            <ul class="people">
              <li [attr.data-viewer]="p.id">
                {{ p.name || 'Guest' }}
                @if (p.identity && !host.inRoom().has(p.identity)) {
                  <span class="note"> (joining)</span>
                }
                <button type="button" class="send-back" (click)="host.act('/api/host/send-back', p.id)">Send back</button>
              </li>
            </ul>
          } @empty {
            <p class="note">No guests.</p>
          }
        </aside>
      </div>
    }
  `,
})
export class HostComponent {
  readonly host = inject(HostService);
  readonly passcode = signal('');
  readonly signInError = signal('');

  constructor() {
    // Browser-only work after the first render.
    afterNextRender(() => this.host.start());
  }

  async signIn(): Promise<void> {
    this.signInError.set(await this.host.signIn(this.passcode()));
  }

  select(event: Event): void {
    (event.target as HTMLInputElement).select();
  }
}
