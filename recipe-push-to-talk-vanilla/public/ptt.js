// The push-to-talk state, without the DOM or the SDK, so the tests can run it in Node.

/**
 * Keeps the microphone open while something holds it: the Space bar, the
 * button (each a "hold"), or the lock. setOpen(true | false) is called only
 * when the answer changes, so pressing Space while the button is held does
 * nothing, and letting go of one of them keeps the microphone open.
 */
export function createPushToTalk(setOpen) {
  const holds = new Set();
  let locked = false;
  let open = false;
  const update = () => {
    const want = locked || holds.size > 0;
    if (want !== open) {
      open = want;
      setOpen(open);
    }
  };
  return {
    press(hold) { holds.add(hold); update(); },
    release(hold) { holds.delete(hold); update(); },
    /** Let go of every hold: the page lost the focus and a key-up may never come. The lock stays. */
    releaseAll() { holds.clear(); update(); },
    toggleLock() { locked = !locked; update(); return locked; },
    /** Back to closed, for example when the call ends. */
    reset() { holds.clear(); locked = false; open = false; },
    get open() { return open; },
    get locked() { return locked; },
  };
}

/** True while the user types somewhere: Space must type a space there, not open the microphone. */
export function isTyping(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}
