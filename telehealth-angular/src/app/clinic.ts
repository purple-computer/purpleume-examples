// The clinic: create visit links, see who is waiting and for how long, Admit,
// Join and End visit. The list is asked for again every few seconds.
import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Subject, catchError, firstValueFrom, merge, of, startWith, switchMap, timer } from 'rxjs';

import { serverError } from './errors';
import { waitTime } from './wait-time';

export interface ClinicVisit {
  readonly id: string;
  readonly path: string;
  readonly status: 'open' | 'waiting' | 'admitted' | 'ended';
  readonly name?: string;
  readonly createdAt: number;
  readonly waitingSince?: number;
  readonly admittedAt?: number;
  readonly endedAt?: number;
}

@Component({
  selector: 'app-clinic',
  imports: [RouterLink],
  template: `
    <h1>Clinic</h1>
    <div class="controls">
      <button id="new-visit" type="button" (click)="create()">New visit</button>
      <button id="sign-out" type="button" class="secondary" (click)="signOut()">Sign out</button>
    </div>
    @if (created(); as v) {
      <p class="created">Send this link to the patient: <a id="visit-link" [href]="v.path" target="_blank">{{ origin + v.path }}</a></p>
    }
    <table class="visits">
      <thead><tr><th>Visit</th><th>Patient</th><th>Status</th><th>Waiting</th><th></th></tr></thead>
      <tbody>
        @for (v of visits(); track v.id) {
          <tr [attr.data-visit]="v.id" [attr.data-status]="v.status">
            <td><code>{{ v.id.slice(0, 10) }}</code></td>
            <td>{{ v.name || '-' }}</td>
            <td>{{ v.status }}</td>
            <td>{{ v.status === 'waiting' ? wait(v.waitingSince) : '' }}</td>
            <td class="actions">
              @if (v.status === 'waiting') {
                <button type="button" class="admit" (click)="admit(v)">Admit</button>
              }
              @if (v.status === 'waiting' || v.status === 'admitted') {
                <a class="button join" [routerLink]="['/clinic/visit', v.id]">Join</a>
              }
              @if (v.status !== 'ended') {
                <button type="button" class="secondary end" (click)="end(v)">End visit</button>
              }
            </td>
          </tr>
        } @empty {
          <tr><td colspan="5">No visits yet. Press New visit and send the link to a patient.</td></tr>
        }
      </tbody>
    </table>
    @if (note()) {
      <p class="error" role="alert">{{ note() }}</p>
    }
  `,
})
export class ClinicComponent {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #reload = new Subject<void>();
  readonly origin = location.origin;
  readonly visits = signal<readonly ClinicVisit[]>([]);
  readonly created = signal<ClinicVisit | undefined>(undefined);
  readonly note = signal('');
  #now = Date.now();

  constructor() {
    // Every 3 seconds, and at once after Admit, End visit or New visit.
    merge(timer(0, 3000), this.#reload.pipe(startWith(undefined)))
      .pipe(
        switchMap(() =>
          this.#http.get<{ visits: ClinicVisit[]; now: number }>('/api/clinic/visits').pipe(catchError((err: unknown) => of({ error: serverError(err) }))),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((answer) => {
        if ('error' in answer) return this.note.set(answer.error);
        this.#now = answer.now;
        this.visits.set(answer.visits);
      });
  }

  wait(since: number | undefined): string {
    return waitTime(since, this.#now);
  }

  async create(): Promise<void> {
    await this.#act(async () => this.created.set(await firstValueFrom(this.#http.post<ClinicVisit>('/api/clinic/visits', null))));
  }

  async admit(v: ClinicVisit): Promise<void> {
    await this.#act(async () => {
      await firstValueFrom(this.#http.post(`/api/clinic/visits/${v.id}/admit`, null));
      await this.#router.navigate(['/clinic/visit', v.id]);
    });
  }

  async end(v: ClinicVisit): Promise<void> {
    await this.#act(() => firstValueFrom(this.#http.post(`/api/clinic/visits/${v.id}/end`, null)));
  }

  async signOut(): Promise<void> {
    await firstValueFrom(this.#http.post('/api/clinic/sign-out', null));
    await this.#router.navigate(['/clinic/sign-in']);
  }

  async #act(run: () => Promise<unknown>): Promise<void> {
    this.note.set('');
    try {
      await run();
    } catch (err) {
      this.note.set(serverError(err));
    }
    this.#reload.next();
  }
}
