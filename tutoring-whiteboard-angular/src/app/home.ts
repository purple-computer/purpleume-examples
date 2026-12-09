import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { LessonApi, messageOf } from './lesson-api';

/** The tutor types the passcode and opens a lesson; the page moves to the tutor's link. */
@Component({
  selector: 'app-home',
  imports: [FormsModule],
  template: `
    <form (ngSubmit)="open()">
      <label>Tutor passcode <input id="passcode" name="passcode" type="password" [(ngModel)]="passcode" required /></label>
      <button id="open" [disabled]="busy()">Open a lesson</button>
    </form>
    <p class="status error" id="status">{{ error() }}</p>
  `,
})
export class HomeComponent {
  readonly #api = inject(LessonApi);
  readonly #router = inject(Router);
  readonly passcode = signal('');
  readonly busy = signal(false);
  readonly error = signal('');

  async open(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      const links = await this.#api.openLesson(this.passcode());
      // The student's link goes along in the navigation state, for the tutor to copy.
      await this.#router.navigate(['/lesson'], { fragment: `lesson=${links.tutor}`, state: { studentLink: links.student } });
    } catch (err) {
      this.error.set(messageOf(err));
    } finally {
      this.busy.set(false);
    }
  }
}
