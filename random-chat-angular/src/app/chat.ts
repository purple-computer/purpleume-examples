// /chat: the status line, the controls, the two videos and the text chat.
import { Component, inject } from '@angular/core';

import { ChatBoxComponent } from './chat-box';
import { ChatService } from './chat.service';
import { TileComponent } from './tile';

@Component({
  selector: 'app-chat',
  imports: [ChatBoxComponent, TileComponent],
  providers: [ChatService],
  template: `
    <p role="status" class="status">
      @switch (chat.phase()) {
        @case ('idle') { Press Start to meet someone. }
        @case ('searching') { Looking for someone... }
        @case ('connecting') { Connecting... }
        @case ('talking') { {{ chat.reconnecting() ? 'Reconnecting...' : 'Connected. Say hello.' }} }
        @case ('stopped') { Stopped. }
      }
      @if (chat.note()) {
        <span class="note">{{ chat.note() }}</span>
      }
    </p>
    @if (chat.moderationPaused()) {
      <p role="status" class="paused">Moderation is paused, so video in this call is not being checked right now.</p>
    }

    <div class="controls">
      @if (chat.phase() === 'idle' || chat.phase() === 'stopped') {
        <button id="start" type="button" (click)="chat.start()">Start</button>
      }
      @if (chat.inCall()) {
        <button id="next" type="button" (click)="chat.next()">Next</button>
      }
      @if (chat.phase() === 'talking' && chat.peerHere()) {
        <button id="report" type="button" (click)="chat.report()">Report</button>
      }
      @if (chat.phase() === 'searching' || chat.inCall()) {
        <button id="stop" type="button" class="secondary" (click)="chat.stop()">Stop</button>
      }
      @if (chat.playbackBlocked()) {
        <!-- Some browsers do not play sound until the user clicks something. -->
        <button type="button" (click)="chat.resumePlayback()">Play sound</button>
      }
    </div>

    <div class="stage">
      <app-tile id="stranger" [tile]="chat.stranger()" label="Stranger" />
      <app-tile id="me" [tile]="chat.me()" label="You" [local]="true" />
    </div>

    @if (chat.inCall()) {
      <app-chat-box [lines]="chat.lines()" [canSend]="chat.canSend()" (sent)="chat.send($event)" />
    }
  `,
})
export class ChatComponent {
  readonly chat = inject(ChatService);
}
