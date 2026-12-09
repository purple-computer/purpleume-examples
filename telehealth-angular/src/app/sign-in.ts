import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { serverError } from './errors';

// The clinician's sign-in. The passcode stands in for your clinicians'
// accounts; the server answers with a signed, HTTP-only cookie.
@Component({
  selector: 'app-sign-in',
  imports: [FormsModule],
  template: `
    <h1>Clinic sign-in</h1>
    <form (ngSubmit)="signIn()">
      <label>Clinician passcode <input id="passcode" name="passcode" type="password" [(ngModel)]="passcode" required /></label>
      <button id="sign-in">Sign in</button>
    </form>
    @if (note()) {
      <p class="error" role="alert">{{ note() }}</p>
    }
  `,
})
export class SignInComponent {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly passcode = signal('');
  readonly note = signal('');

  async signIn(): Promise<void> {
    this.note.set('');
    try {
      await firstValueFrom(this.#http.post('/api/clinic/sign-in', { passcode: this.passcode() }));
      await this.#router.navigate(['/clinic']);
    } catch (err) {
      this.note.set(serverError(err));
    }
  }
}
