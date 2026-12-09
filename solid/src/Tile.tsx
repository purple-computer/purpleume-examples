// One participant: their screen (or camera) in a <video>, their sound in an <audio>.
// Props are read through `props.person.x`, never destructured: destructuring
// reads the value once and the tile would stop following a new track.
import type { Track } from '@purpleume/rtc';
import { createEffect, on, onCleanup } from 'solid-js';

import type { Person } from './call.ts';

/** Attaches the track to the element while both exist; detaches the previous one. */
function follow(track: () => Track | undefined, el: () => HTMLMediaElement | undefined) {
  createEffect(on([track, el], ([t, e], prev) => {
    const [oldTrack, oldEl] = prev ?? [];
    if (oldTrack && oldEl && (oldTrack !== t || oldEl !== e)) oldTrack.detach(oldEl);
    if (t && e) t.attach(e);
  }));
  onCleanup(() => {
    const t = track();
    const e = el();
    if (t && e) t.detach(e);
  });
}

export function Tile(props: { person: Person }) {
  let video: HTMLVideoElement | undefined;
  let audio: HTMLAudioElement | undefined;
  // This effect re-runs only when this person's screen or camera track changes.
  follow(() => props.person.screen ?? props.person.camera, () => video);
  follow(() => props.person.microphone, () => audio);

  return (
    <div class="tile" classList={{ muted: props.person.micMuted }} data-identity={props.person.identity}>
      <video ref={video} />
      {!props.person.isLocal && <audio ref={audio} hidden />}
      <span class="name">
        <i class="dot" data-quality={props.person.quality} title={`Connection: ${props.person.quality}`} />
        {props.person.name}
      </span>
    </div>
  );
}
