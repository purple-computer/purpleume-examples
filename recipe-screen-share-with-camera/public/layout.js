// Who presents and where each tile goes. Plain functions over the SDK's
// participants (identity, isLocal, publications), so the tests can run them
// in Node with stand-ins.

/** True when the participant publishes a screen right now. */
export function isSharing(participant) {
  for (const pub of participant?.publications?.values?.() ?? []) if (pub.source === 'screen') return true;
  return false;
}

/**
 * The identity of the participant whose screen is on the stage, or null.
 * One screen at a time: when two arrive at once (both clicked in the same
 * second), the one listed first wins on every page, because every page sorts
 * the same identities the same way.
 */
export function presenterOf(participants) {
  const sharing = [...participants].filter(isSharing).map((p) => p.identity).sort();
  return sharing[0] ?? null;
}

/** Where a camera tile goes: beside the screen for the presenter, in the strip for everyone else. */
export function placeOf(identity, presenter) {
  if (presenter === null) return 'grid';
  return identity === presenter ? 'side' : 'strip';
}

/**
 * The Share button: shown when the token allows the screen and the browser
 * can capture one; enabled unless someone else is presenting.
 */
export function shareButton({ sources, hasDisplayMedia, presenter, me }) {
  const show = sources.includes('screen') && hasDisplayMedia;
  if (!show) return { show, enabled: false, label: 'Share screen' };
  if (presenter === me) return { show, enabled: true, label: 'Stop sharing' };
  if (presenter !== null) return { show, enabled: false, label: 'Someone is presenting' };
  return { show, enabled: true, label: 'Share screen' };
}
