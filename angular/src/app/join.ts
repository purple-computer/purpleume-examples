import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { savedName, saveName } from './profile';

@Component({
  selector: 'app-join',
  imports: [FormsModule],
  template: `
    <form (ngSubmit)="join()">
      <label>Room <input id="room" name="room" [(ngModel)]="room" required pattern="[a-z0-9][a-z0-9\\-]{2,39}" autocomplete="off" /></label>
      <label>Your name <input id="name" name="name" [(ngModel)]="name" required maxlength="40" autocomplete="nickname" /></label>
      <button id="join">Join</button>
    </form>
    @if (left()) {
      <p class="status">Left the room: {{ left() }}</p>
    }
  `,
})
export class JoinComponent {
  readonly #router = inject(Router);
  /** Query parameters, bound by withComponentInputBinding(). */
  readonly roomParam = input<string | undefined>(undefined, { alias: 'room' });
  readonly left = input<string | undefined>();
  readonly room = signal('lobby');
  readonly name = signal(savedName());

  ngOnInit(): void {
    const r = this.roomParam();
    if (r) this.room.set(r);
  }

  join(): void {
    saveName(this.name().trim());
    void this.#router.navigate(['/call', this.room().trim().toLowerCase()]);
  }
}
