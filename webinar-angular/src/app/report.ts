// /report: who attended and for how long, from the webhooks. Presenters only
// (the guard picks the page; the API refuses everyone else).
import { Component, inject, signal } from '@angular/core';

import { WebinarApi, messageOf, type Attendee } from './webinar-api';

@Component({
  selector: 'app-report',
  template: `
    <h2>Attendance</h2>
    <button class="secondary" (click)="load()">Refresh</button>
    @if (error()) {
      <p class="error">{{ error() }}</p>
    }
    @if (rows(); as rows) {
      @if (rows.length === 0) {
        <p>Nothing yet. Set up the webhook endpoint (see the README).</p>
      } @else {
        <table id="attendance">
          <thead><tr><th>Name</th><th>Minutes</th><th></th></tr></thead>
          <tbody>
            @for (r of rows; track r.identity) {
              <tr><td>{{ r.name ?? r.identity }}</td><td>{{ minutes(r.seconds) }}</td><td>{{ r.present ? 'here now' : '' }}</td></tr>
            }
          </tbody>
        </table>
      }
    }
  `,
})
export class ReportComponent {
  readonly #api = inject(WebinarApi);
  readonly rows = signal<Attendee[] | null>(null);
  readonly error = signal('');
  readonly minutes = (s: number) => Math.round(s / 60);

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    try {
      this.rows.set(await this.#api.attendance());
      this.error.set('');
    } catch (err) {
      this.error.set(messageOf(err));
    }
  }
}
