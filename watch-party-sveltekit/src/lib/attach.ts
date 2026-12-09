// {@attach track(t)} renders a purpleUMe track into the element it is placed on.
// When t changes, Svelte runs the cleanup (detach) and attaches the new track.
import type { Track } from '@purpleume/rtc';
import type { Attachment } from 'svelte/attachments';

export function track(t: Track | undefined): Attachment<HTMLMediaElement> {
  return (element) => {
    if (!t) return;
    t.attach(element);
    return () => {
      t.detach(element);
    };
  };
}
