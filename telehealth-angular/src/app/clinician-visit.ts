// /clinic/visit/:id: the clinician in the visit. End visit closes the room on
// the server, which disconnects the patient too.
import { HttpClient } from '@angular/common/http';
import { Component, afterNextRender, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { CallViewComponent } from './call-view';
import { CallService } from './call.service';
import { serverError } from './errors';

@Component({
  selector: 'app-clinician-visit',
  imports: [CallViewComponent, RouterLink],
  providers: [CallService],
  template: `
    <h1>Visit</h1>
    @if (call.state() === 'disconnected') {
      <p class="status">{{ call.ended() ? 'The visit has ended.' : 'You left the visit.' }} <a routerLink="/clinic">Back to the clinic</a></p>
    } @else {
      <app-call-view>
        <button id="end-visit" type="button" (click)="end()">End visit</button>
        <button id="leave" type="button" class="secondary" (click)="leave()">Leave</button>
      </app-call-view>
    }
    @if (note()) {
      <p class="error" role="alert">{{ note() }}</p>
    }
  `,
})
export class ClinicianVisitComponent {
  readonly call = inject(CallService);
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  /** The :id route parameter, bound by withComponentInputBinding(). */
  readonly id = input.required<string>();
  readonly note = signal('');

  constructor() {
    afterNextRender(() => void this.call.join(`/api/clinic/visits/${this.id()}/token`));
  }

  async end(): Promise<void> {
    try {
      await firstValueFrom(this.#http.post(`/api/clinic/visits/${this.id()}/end`, null));
    } catch (err) {
      this.note.set(serverError(err));
    }
  }

  async leave(): Promise<void> {
    await this.call.leave();
    await this.#router.navigate(['/clinic']);
  }
}
