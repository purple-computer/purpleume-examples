// The chat box: the lines so far and a field to send one.
import { Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { Line } from './class-room.service';

@Component({
  selector: 'app-chat',
  imports: [FormsModule],
  template: `
    <section class="chat" aria-label="Chat">
      <ol>
        @for (line of lines(); track $index) {
          <li [class.mine]="line.mine"><b>{{ line.who }}:</b> {{ line.text }}</li>
        }
      </ol>
      <form (ngSubmit)="submit()">
        <input name="message" [(ngModel)]="text" maxlength="500" placeholder="Type a message" [disabled]="!canSend()" aria-label="Message" />
        <button [disabled]="!canSend() || !text().trim()">Send</button>
      </form>
    </section>
  `,
})
export class ChatComponent {
  readonly lines = input.required<readonly Line[]>();
  readonly canSend = input(false);
  readonly send = output<string>();
  readonly text = signal('');

  submit(): void {
    this.send.emit(this.text().slice(0, 500));
    this.text.set('');
  }
}
