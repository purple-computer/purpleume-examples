import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Track } from '@purpleume/rtc';

import { AttachTrackDirective } from './attach-track.directive';

// A stand-in for the SDK's Track: only attach and detach.
function fakeTrack() {
  return { attach: vi.fn((el: HTMLMediaElement) => el), detach: vi.fn(() => []) };
}

@Component({
  imports: [AttachTrackDirective],
  template: `@if (shown()) { <video [appAttachTrack]="track()"></video> }`,
})
class Host {
  readonly track = signal<Track | undefined>(undefined);
  readonly shown = signal(true);
}

describe('AttachTrackDirective', () => {
  it('attaches the track to its video, follows a new track, and detaches on destroy', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    const first = fakeTrack();
    fixture.componentInstance.track.set(first as unknown as Track);
    await fixture.whenStable();
    expect(first.attach).toHaveBeenCalledWith(video);

    const second = fakeTrack();
    fixture.componentInstance.track.set(second as unknown as Track);
    await fixture.whenStable();
    expect(first.detach).toHaveBeenCalledWith(video);
    expect(second.attach).toHaveBeenCalledWith(video);

    fixture.componentInstance.shown.set(false);
    await fixture.whenStable();
    expect(second.detach).toHaveBeenCalledWith(video);
  });

  it('does nothing without a track', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('video')).not.toBeNull();
  });
});
