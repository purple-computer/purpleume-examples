// Connection quality in words and bars. Plain functions, so the tests can run
// them in Node.

/** Lit bars out of three for each ConnectionQuality the SDK reports. */
export function barsOf(quality) {
  return { excellent: 3, good: 2, poor: 1, lost: 0 }[quality] ?? 2;
}

/** The tooltip of a participant's bars. Poor on someone else's tile is their link, not yours. */
export function meaningOf(quality, isLocal) {
  const who = isLocal ? 'Your connection' : 'Their connection';
  switch (quality) {
    case 'excellent': return `${who} is excellent.`;
    case 'good': return `${who} is good.`;
    case 'poor': return isLocal
      ? 'Your connection is poor: weak Wi-Fi, a busy upload (backups, large uploads) or a VPN are the usual causes.'
      : 'Their connection is poor. Your own link is not the problem.';
    case 'lost': return isLocal ? 'No media is flowing from you right now.' : 'No media is flowing from them right now.';
    default: return `${who}: ${quality}`;
  }
}

/** The pre-join verdict on a round trip in milliseconds. */
export function rttVerdict(ms) {
  if (!Number.isFinite(ms)) return { level: 'unknown', text: 'Could not measure the round trip. You can still join.' };
  if (ms < 100) return { level: 'good', text: `Round trip ${Math.round(ms)} ms: good for calls.` };
  if (ms < 250) return { level: 'fair', text: `Round trip ${Math.round(ms)} ms: fine, with a slight delay.` };
  return { level: 'poor', text: `Round trip ${Math.round(ms)} ms: expect delay and lower video quality. A wired connection or another network may help.` };
}

/**
 * Watches your own quality and says when it has stayed poor (or lost) for
 * `afterMs`: the moment to suggest turning the camera off so that the voice
 * keeps going. Says it once per poor spell.
 */
export function poorWatch(afterMs = 20_000) {
  let since = null;
  let told = false;
  return {
    /** Feed every quality change; returns true once when the spell is long enough. */
    update(quality, now = Date.now()) {
      if (quality !== 'poor' && quality !== 'lost') {
        since = null;
        told = false;
        return false;
      }
      since ??= now;
      if (!told && now - since >= afterMs) {
        told = true;
        return true;
      }
      return false;
    },
    /** For a timer: true once when still poor and the time has passed. */
    check(now = Date.now()) {
      if (since === null || told || now - since < afterMs) return false;
      told = true;
      return true;
    },
  };
}

/** The best round trip from measureRtt results; failed measurements are skipped. */
export function bestOf(results) {
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length) return null;
  return ok.reduce((a, b) => (b.rttMs < a.rttMs ? b : a));
}
