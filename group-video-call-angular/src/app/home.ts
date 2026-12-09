import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

// Creates a meeting link. In your app this is a button for signed-in users;
// here the host passcode stands in for the sign-in.
@Component({
  selector: 'app-home',
  imports: [FormsModule, RouterLink],
  template: `
    <h1>Meetings</h1>
    @if (path()) {
      <section aria-label="Your meeting">
        <p>Send this link to the people you want in the meeting:</p>
        <p><a id="meeting-link" [routerLink]="path()">{{ origin + path() }}</a></p>
        <p><a class="button" [routerLink]="path()">Open the meeting</a></p>
      </section>
    } @else {
      <form (ngSubmit)="create()" aria-label="New meeting">
        <label>Host passcode <input id="passcode" name="passcode" type="password" [(ngModel)]="passcode" required /></label>
        <button id="create">New meeting</button>
      </form>
    }
    @if (note()) {
      <p class="error" role="alert">{{ note() }}</p>
    }
  `,
})
export class HomeComponent {
  readonly #http = inject(HttpClient);
  readonly origin = location.origin;
  readonly passcode = signal('');
  readonly path = signal('');
  readonly note = signal('');

  async create(): Promise<void> {
    this.note.set('');
    try {
      const answer = await firstValueFrom(this.#http.post<{ id: string; path: string }>('/api/meetings', { passcode: this.passcode() }));
      this.path.set(answer.path);
    } catch (err) {
      const answer = err instanceof HttpErrorResponse ? (err.error as { error?: string } | null) : null;
      this.note.set(answer?.error ?? `The server answered ${(err as HttpErrorResponse).status}.`);
    }
  }
}
