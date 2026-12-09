// /visit/:id: the patient's side. A pre-visit check (camera preview and the
// connection to purpleUMe), then the waiting room, which asks the server every
// few seconds until the clinician has admitted the patient, then the call.
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, type ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { listRegions, measureRtt } from '@purpleume/rtc';
import { catchError, firstValueFrom, of, switchMap, takeWhile, timer } from 'rxjs';

import { CallViewComponent } from './call-view';
import { CallService } from './call.service';
import { serverError } from './errors';

type Phase = 'check' | 'waiting' | 'call';
type VisitStatus = 'open' | 'waiting' | 'admitted' | 'ended';

@Component({
  selector: 'app-patient',
  imports: [CallViewComponent, FormsModule],
  providers: [CallService],
  template: `
    @switch (phase()) {
      @case ('check') {
        <h1>Before your visit</h1>
        <form class="check" (ngSubmit)="checkIn()">
          <video #preview autoplay playsinline muted class="mirror"></video>
          <p class="status" id="rtt">{{ rtt() }}</p>
          <label>Your name <input id="name" name="name" [(ngModel)]="name" maxlength="40" required autocomplete="name" /></label>
          <button id="check-in" [disabled]="busy()">I am ready</button>
        </form>
      }
      @case ('waiting') {
        <h1>Waiting room</h1>
        <p class="status" id="waiting" role="status">Thank you, {{ name() }}. The clinician will let you in shortly. Keep this page open.</p>
      }
      @case ('call') {
        <h1>Your visit</h1>
        @if (call.state() === 'disconnected') {
          <p class="status" id="ended" role="status">{{ call.ended() ? 'The visit has ended. You can close this page.' : 'You left the visit.' }}</p>
          @if (!call.ended()) {
            <button id="rejoin" type="button" (click)="rejoin()">Join again</button>
          }
        } @else {
          <app-call-view>
            <button id="leave" type="button" class="secondary" (click)="call.leave()">Leave</button>
          </app-call-view>
        }
      }
    }
    @if (note()) {
      <p class="error" role="alert">{{ note() }}</p>
    }
  `,
})
export class PatientComponent {
  readonly call = inject(CallService);
  readonly #http = inject(HttpClient);
  readonly #destroyRef = inject(DestroyRef);
  /** The :id route parameter, bound by withComponentInputBinding(). */
  readonly id = input.required<string>();
  readonly phase = signal<Phase>('check');
  readonly name = signal('');
  readonly rtt = signal('Checking your connection...');
  readonly note = signal('');
  readonly busy = signal(false);
  readonly preview = viewChild<ElementRef<HTMLVideoElement>>('preview');

  constructor() {
    // The camera preview, while the check is on screen; stopped when it goes.
    effect((onCleanup) => {
      const video = this.preview()?.nativeElement;
      if (!video) return;
      let stream: MediaStream | undefined;
      let gone = false;
      onCleanup(() => {
        gone = true;
        stream?.getTracks().forEach((t) => t.stop());
      });
      navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(
        (s) => {
          stream = s;
          if (gone) s.getTracks().forEach((t) => t.stop());
          else video.srcObject = s;
        },
        (err: Error) => this.note.set(`Camera or microphone: ${err.message}. Allow them for this site before your visit.`),
      );
    });
    void this.#measure();
  }

  // The round trip to the nearest available purpleUMe region, before joining.
  async #measure(): Promise<void> {
    try {
      const region = (await listRegions()).find((r) => r.status === 'available');
      if (!region) return this.rtt.set('No region answered. Check your connection.');
      const result = await measureRtt(region.id);
      const ms = Math.round(result.rttMs);
      this.rtt.set(`Connection to ${region.name}: ${ms} ms${ms > 250 ? ' (slow: video may stutter)' : ''}`);
    } catch (err) {
      this.rtt.set(`Could not measure the connection: ${serverError(err)}`);
    }
  }

  async checkIn(): Promise<void> {
    this.busy.set(true);
    this.note.set('');
    try {
      const answer = await firstValueFrom(this.#http.post<{ status: VisitStatus }>(`/api/visits/${this.id()}/check-in`, { name: this.name() }));
      if (answer.status === 'admitted') this.#enter();
      else this.#wait();
    } catch (err) {
      this.note.set(serverError(err));
    } finally {
      this.busy.set(false);
    }
  }

  // The waiting room: ask every 3 seconds until admitted or ended. Only the
  // token function decides; this loop only knows when to ask for a token.
  #wait(): void {
    this.phase.set('waiting');
    timer(0, 3000)
      .pipe(
        switchMap(() => this.#http.get<{ status: VisitStatus }>(`/api/visits/${this.id()}/status`).pipe(catchError(() => of({ status: 'waiting' as VisitStatus })))),
        takeWhile(({ status }) => status !== 'admitted' && status !== 'ended', true),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe(({ status }) => {
        if (status === 'admitted') this.#enter();
        if (status === 'ended') this.note.set('This visit has ended.');
      });
  }

  #enter(): void {
    this.phase.set('call');
    void this.call.join(`/api/visits/${this.id()}/token`);
  }

  rejoin(): void {
    location.reload();
  }
}
