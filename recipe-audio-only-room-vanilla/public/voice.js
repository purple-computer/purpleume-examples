// The people list of a voice room. Plain functions over the SDK's
// participants, so the tests can run them in Node with stand-ins.

/** One row per person: speakers (a microphone is published) first, then listeners, by name. */
export function peopleOf(participants) {
  const rows = [...participants].map((p) => {
    const mic = p.getPublication('microphone');
    return {
      identity: p.identity,
      name: p.isLocal ? `${p.name ?? p.identity} (you)` : p.name ?? p.identity,
      speaking: !!mic,
      muted: !!mic?.muted,
      isLocal: p.isLocal,
    };
  });
  return rows.sort((a, b) => Number(b.speaking) - Number(a.speaking) || a.name.localeCompare(b.name));
}

/** The words next to a name. */
export function stateText({ speaking, muted }) {
  if (!speaking) return 'listening';
  return muted ? 'muted' : 'on the mic';
}

/** A line for the status: the room's class and what you may do in it. */
export function roomLine(roomName, { maxResolution, canPublish }) {
  const kind = maxResolution === 'audio' ? 'voice only' : `video up to ${maxResolution ?? '720p'}`;
  return `In ${roomName} (${kind}) as a ${canPublish ? 'speaker' : 'listener'}`;
}
