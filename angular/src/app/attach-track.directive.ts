// <video [appAttachTrack]="track"> renders a purpleUMe track into its host
// element, follows the input when the track changes, and detaches on destroy.
import { Directive, ElementRef, effect, inject, input } from '@angular/core';
import type { Track } from '@purpleume/rtc';

@Directive({ selector: 'video[appAttachTrack], audio[appAttachTrack]' })
export class AttachTrackDirective {
  readonly appAttachTrack = input<Track | undefined>();
  readonly #el = inject<ElementRef<HTMLMediaElement>>(ElementRef).nativeElement;

  constructor() {
    effect((onCleanup) => {
      const track = this.appAttachTrack();
      if (!track) return;
      track.attach(this.#el);
      // Runs when the input changes and when the directive is destroyed.
      onCleanup(() => track.detach(this.#el));
    });
  }
}
