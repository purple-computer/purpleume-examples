// The join form: a typed reactive form. With the presenter passcode the
// server makes the visitor a presenter; without one, an attendee.
import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';

import { WebinarApi, homeOf, messageOf } from './webinar-api';

/** Empty, or 12 or more characters: the server refuses shorter presenter passcodes. */
export const passcodeValidator = Validators.minLength(12);

export function joinForm() {
  return new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(40), Validators.pattern(/\S/)] }),
    passcode: new FormControl('', { nonNullable: true, validators: [passcodeValidator] }),
  });
}

@Component({
  selector: 'app-join',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" class="join">
      <label>Your name <input formControlName="name" maxlength="40" autocomplete="name" /></label>
      <label>Presenter passcode (presenters only) <input formControlName="passcode" type="password" autocomplete="off" /></label>
      <button [disabled]="form.invalid || busy()">{{ form.controls.passcode.value ? 'Join as presenter' : 'Join the webinar' }}</button>
    </form>
    @if (form.controls.passcode.hasError('minlength')) {
      <p class="error">The presenter passcode has 12 or more characters.</p>
    }
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }
  `,
})
export class JoinComponent {
  readonly #api = inject(WebinarApi);
  readonly #router = inject(Router);
  readonly form = joinForm();
  readonly busy = signal(false);
  readonly error = signal('');

  async submit(): Promise<void> {
    const { name, passcode } = this.form.getRawValue();
    this.busy.set(true);
    this.error.set('');
    try {
      const role = await this.#api.join(name.trim(), passcode);
      await this.#router.navigateByUrl(homeOf(role));
    } catch (err) {
      this.error.set(messageOf(err)); // the server's own message, such as "wrong presenter passcode"
    } finally {
      this.busy.set(false);
    }
  }
}
