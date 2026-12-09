// The lobby: name, camera and microphone, with a preview, before joining.
import { HttpClient } from '@angular/common/http';
import { Component, type ElementRef, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { describe, type Devices } from './meeting.service';

@Component({
  selector: 'app-lobby',
  imports: [FormsModule],
  template: `
    <form class="lobby" (ngSubmit)="join()" aria-label="Before you join">
      <h1>Join the meeting</h1>
      <video #preview autoplay playsinline muted class="mirror"></video>
      <label>Your name <input id="name" name="name" [(ngModel)]="name" maxlength="40" required autocomplete="nickname" /></label>
      <label>
        Camera
        <select name="camera" [(ngModel)]="cameraId">
          <option value="">Default</option>
          @for (d of cameras(); track d.deviceId; let i = $index) {
            <option [value]="d.deviceId">{{ d.label || 'Camera ' + (i + 1) }}</option>
          }
        </select>
      </label>
      <label>
        Microphone
        <select name="microphone" [(ngModel)]="microphoneId">
          <option value="">Default</option>
          @for (d of microphones(); track d.deviceId; let i = $index) {
            <option [value]="d.deviceId">{{ d.label || 'Microphone ' + (i + 1) }}</option>
          }
        </select>
      </label>
      <button id="join" [disabled]="joining()">Join</button>
      @if (problem() || note()) {
        <p class="error" role="alert">{{ problem() || note() }}</p>
      }
    </form>
  `,
})
export class LobbyComponent {
  readonly #http = inject(HttpClient);
  readonly meetingId = input.required<string>();
  /** Why the last call ended, shown under the form. */
  readonly note = input('');
  readonly joined = output<Devices>();

  readonly name = signal('');
  readonly cameraId = signal('');
  readonly microphoneId = signal('');
  readonly cameras = signal<MediaDeviceInfo[]>([]);
  readonly microphones = signal<MediaDeviceInfo[]>([]);
  readonly problem = signal('');
  readonly joining = signal(false);
  readonly preview = viewChild.required<ElementRef<HTMLVideoElement>>('preview');

  constructor() {
    // A new preview whenever a device is picked; the old stream stops.
    effect((onCleanup) => {
      const cameraId = this.cameraId();
      const microphoneId = this.microphoneId();
      const video = this.preview().nativeElement;
      let stream: MediaStream | undefined;
      let gone = false;
      onCleanup(() => {
        gone = true;
        stream?.getTracks().forEach((t) => t.stop());
      });
      void (async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: cameraId ? { deviceId: { exact: cameraId } } : true,
            audio: microphoneId ? { deviceId: { exact: microphoneId } } : true,
          });
          if (gone) return stream.getTracks().forEach((t) => t.stop());
          video.srcObject = stream;
          this.problem.set('');
        } catch (err) {
          this.problem.set(`Camera or microphone: ${(err as Error).message}. You can still join and turn them on later.`);
        }
        // Labels are filled in once the page has permission.
        const all = await navigator.mediaDevices.enumerateDevices();
        if (gone) return;
        this.cameras.set(all.filter((d) => d.kind === 'videoinput'));
        this.microphones.set(all.filter((d) => d.kind === 'audioinput'));
      })();
    });
  }

  // The server makes the identity and keeps it in a signed cookie; the page
  // only sends the name.
  async join(): Promise<void> {
    this.joining.set(true);
    try {
      await firstValueFrom(this.#http.post(`/api/meetings/${this.meetingId()}/join`, { name: this.name() }));
      this.joined.emit({ cameraId: this.cameraId() || undefined, microphoneId: this.microphoneId() || undefined });
    } catch (err) {
      this.problem.set(describe(err));
    } finally {
      this.joining.set(false);
    }
  }
}
