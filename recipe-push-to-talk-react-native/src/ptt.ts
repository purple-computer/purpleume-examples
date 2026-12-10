// The push-to-talk state, without React Native or the SDK, so the tests run it
// in Node.

/**
 * Keeps the microphone open while something holds it (the button) or the
 * lock is on. `setOpen(true | false)` is called only when the answer changes.
 * The calls run one after another, so a quick tap cannot end with the mute
 * and the unmute applied out of order.
 */
export function createPushToTalk(setOpen: (open: boolean) => Promise<void>, onError: (err: unknown) => void = () => {}) {
  const holds = new Set<string>();
  let locked = false;
  let open = false;
  let queue: Promise<void> = Promise.resolve();
  const update = () => {
    const want = locked || holds.size > 0;
    if (want === open) return;
    open = want;
    queue = queue.then(() => setOpen(want)).catch(onError);
  };
  return {
    press(hold: string) {
      holds.add(hold);
      update();
    },
    release(hold: string) {
      holds.delete(hold);
      update();
    },
    /** The app left the foreground: let go of everything, the lock too. */
    away() {
      holds.clear();
      locked = false;
      update();
    },
    toggleLock(): boolean {
      locked = !locked;
      update();
      return locked;
    },
    /** Resolves when every setOpen asked for so far has run. */
    settled: () => queue,
    get open() {
      return open;
    },
    get locked() {
      return locked;
    },
  };
}

export type PushToTalk = ReturnType<typeof createPushToTalk>;

/** Whether a participant is talking now: the microphone is published and not muted. */
export function isTalking(mic: { muted: boolean } | undefined): boolean {
  return !!mic && !mic.muted;
}

/** The names of who is talking, for the line above the button. */
export function talkingLine(names: readonly string[]): string {
  if (names.length === 0) return 'Nobody is talking';
  if (names.length === 1) return `${names[0]} is talking`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are talking`;
}
