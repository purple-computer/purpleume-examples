// The viewer's page at /: watching, raising a hand, and joining again on
// stage and back.
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { StageGridComponent } from './stage-view';
import { WatchService } from './watch.service';

@Component({
  selector: 'app-watch',
  imports: [FormsModule, StageGridComponent],
  providers: [WatchService],
  template: `
    <h1>Live stage</h1>
    <p class="note">Watch the broadcast. Raise your hand and the host can bring you on stage, on camera.</p>
    @if (watch.phase() === 'idle' || watch.phase() === 'stopped') {
      <form class="join" (ngSubmit)="watch.join(name())">
        @if (watch.note()) {
          <p role="status">{{ watch.note() }}</p>
        }
        <label>Your name, shown if you go on stage <input id="name" name="name" [(ngModel)]="name" maxlength="40" placeholder="Guest" /></label>
        <button id="watch">Watch</button>
      </form>
    } @else {
      <p role="status" class="status">
        @if (watch.phase() === 'connecting') {
          Connecting...
        } @else if (watch.reconnecting()) {
          Reconnecting...
        } @else if (watch.place() === 'raised') {
          Your hand is up. The host can bring you on stage.
        }
        @if (watch.note()) {
          <span class="note"> {{ watch.note() }}</span>
        }
      </p>
      <div class="controls">
        @if (watch.phase() === 'watching') {
          @switch (watch.place()) {
            @case ('audience') { <button id="raise" type="button" (click)="watch.raiseHand(true)">Raise hand</button> }
            @case ('raised') { <button id="lower" type="button" (click)="watch.raiseHand(false)">Lower hand</button> }
            @case ('stage') { <button id="leave-stage" type="button" (click)="watch.leaveStage()">Leave the stage</button> }
          }
        }
        @if (watch.playbackBlocked()) {
          <!-- Some browsers do not play sound until the user clicks something. -->
          <button type="button" (click)="watch.resumePlayback()">Play sound</button>
        }
      </div>
      @if (watch.room()) {
        <app-stage-grid [stage]="watch.stage()" empty="Waiting for the host to go live." />
      }
    }
  `,
})
export class WatchComponent {
  readonly watch = inject(WatchService);
  readonly name = signal('');
}
