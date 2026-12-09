// The page: after a reload it goes back into the class the cookie belongs to;
// otherwise it shows the forms to join as a student or start a class as the
// teacher.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, afterNextRender, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { StudentComponent } from './student';
import { TeacherComponent } from './teacher';

type View = { kind: 'loading' } | { kind: 'home' } | { kind: 'teacher'; code: string } | { kind: 'student'; name: string };
type Me = { role: 'teacher' | 'student' | null; code?: string; name?: string; ended?: boolean };

@Component({
  selector: 'app-home',
  imports: [FormsModule, StudentComponent, TeacherComponent],
  template: `
    <h1>Online class</h1>
    @switch (view().kind) {
      @case ('teacher') {
        <app-teacher [code]="teacherCode()" (ended)="back($event)" />
      }
      @case ('student') {
        <app-student [name]="studentName()" (left)="back($event)" />
      }
      @case ('home') {
        @if (note()) {
          <p class="note" role="status">{{ note() }}</p>
        }
        <div class="forms">
          <form aria-label="Join as a student" (ngSubmit)="joinClass()">
            <h2>Join a class</h2>
            <label>Class code <input id="code" name="code" [ngModel]="code()" (ngModelChange)="code.set($event.toUpperCase())" maxlength="6" autocomplete="off" required /></label>
            <label>Your name <input id="name" name="name" [(ngModel)]="name" maxlength="40" required /></label>
            <button id="join" [disabled]="busy()">Join</button>
          </form>
          <!-- Stands in for your sign-in: replace it with your own accounts. -->
          <form aria-label="Start a class as the teacher" (ngSubmit)="startClass()">
            <h2>Teach a class</h2>
            <label>Teacher passcode <input id="passcode" name="passcode" type="password" [(ngModel)]="passcode" required /></label>
            <button id="start" [disabled]="busy()">Start a class</button>
          </form>
        </div>
      }
    }
  `,
})
export class HomeComponent {
  readonly #http = inject(HttpClient);
  /** A link from the teacher, /?code=K7MQ2D, fills in the code (withComponentInputBinding). */
  readonly codeParam = input<string | undefined>(undefined, { alias: 'code' });

  readonly view = signal<View>({ kind: 'loading' });
  readonly note = signal('');
  readonly code = signal('');
  readonly name = signal('');
  readonly passcode = signal('');
  readonly busy = signal(false);

  constructor() {
    afterNextRender(async () => {
      this.code.set((this.codeParam() ?? '').toUpperCase());
      try {
        const me = await firstValueFrom(this.#http.get<Me>('/api/me'));
        if (me.role === 'teacher') return this.view.set({ kind: 'teacher', code: me.code ?? '' });
        if (me.role === 'student') return this.view.set({ kind: 'student', name: me.name ?? '' });
        if (me.ended) this.note.set('The class has ended.');
      } catch (err) {
        this.note.set(errorText(err));
      }
      this.view.set({ kind: 'home' });
    });
  }

  teacherCode(): string {
    const v = this.view();
    return v.kind === 'teacher' ? v.code : '';
  }

  studentName(): string {
    const v = this.view();
    return v.kind === 'student' ? v.name : '';
  }

  back(why: string): void {
    this.note.set(why);
    this.view.set({ kind: 'home' });
  }

  async joinClass(): Promise<void> {
    await this.#submit('/api/join', { code: this.code(), name: this.name() }, (a) => this.view.set({ kind: 'student', name: a.name ?? this.name().trim() }));
  }

  async startClass(): Promise<void> {
    await this.#submit('/api/teacher', { passcode: this.passcode() }, (a) => this.view.set({ kind: 'teacher', code: a.code ?? '' }));
  }

  async #submit(path: string, body: unknown, done: (answer: { code?: string; name?: string }) => void): Promise<void> {
    this.busy.set(true);
    try {
      done(await firstValueFrom(this.#http.post<{ code?: string; name?: string }>(path, body)));
    } catch (err) {
      this.note.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}

function errorText(err: unknown): string {
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `The server answered ${err.status}.`;
  return String(err);
}
