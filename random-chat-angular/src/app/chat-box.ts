// The text chat beside the video. Lines are rendered as text: Angular escapes
// interpolated values.
import { Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { Line } from './chat.service';

@Component({
  selector: 'app-chat-box',
  imports: [FormsModule],
  template: `
    <section class="chat" aria-label="Chat">
      <ol>
        @for (line of lines(); track $index) {
          <li [class]="line.from"><b>{{ line.from === 'you' ? 'You' : 'Stranger' }}:</b> {{ line.text }}</li>
        }
      </ol>
      <form (ngSubmit)="submit()">
        <input id="message" name="message" [(ngModel)]="text" maxlength="500" placeholder="Type a message" [disabled]="!canSend()" aria-label="Message" />
        <button id="send" [disabled]="!canSend() || !text().trim()">Send</button>
      </form>
    </section>
  `,
})
export class ChatBoxComponent {
  readonly lines = input.required<readonly Line[]>();
  readonly canSend = input(false);
  readonly sent = output<string>();
  readonly text = signal('');

  submit(): void {
    this.sent.emit(this.text().slice(0, 500));
    this.text.set('');
  }
}
