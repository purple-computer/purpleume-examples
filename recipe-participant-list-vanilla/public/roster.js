// Who is in the room, in a stable order, and how to word their state.
//
// No SDK import: index.html passes the SDK's participants in, and the tests
// pass plain objects of the same shape ({ identity, name, isLocal,
// connectionQuality, getPublication(source) }).

export class Roster {
  /** identity -> { participant, seq } */
  #people = new Map();
  #seq = 0;

  /** Starts over from the participants of a room: you, then those already there. */
  seed(local, remotes) {
    this.#people.clear();
    this.add(local);
    for (const p of remotes) this.add(p);
  }

  add(participant) {
    const known = this.#people.get(participant.identity);
    // Keep the place of someone already listed; take the newer object.
    this.#people.set(participant.identity, { participant, seq: known ? known.seq : this.#seq++ });
  }

  clear() {
    this.#people.clear();
  }

  remove(identity) {
    const known = this.#people.get(identity);
    this.#people.delete(identity);
    return known?.participant;
  }

  /**
   * After a reconnect the SDK has caught up with the room: keep whoever is
   * still there (in their place), add newcomers, drop the rest. Returns the
   * participants that were dropped.
   */
  reconcile(local, remotes) {
    const now = new Map([[local.identity, local], ...[...remotes].map((p) => [p.identity, p])]);
    const gone = [];
    for (const [identity, { participant }] of this.#people) if (!now.has(identity)) gone.push(participant);
    for (const p of gone) this.#people.delete(p.identity);
    for (const p of now.values()) this.add(p);
    return gone;
  }

  get size() {
    return this.#people.size;
  }

  /** You first, then everyone else in the order they joined. */
  list() {
    return [...this.#people.values()]
      .sort((a, b) => (a.participant.isLocal ? -1 : b.participant.isLocal ? 1 : a.seq - b.seq))
      .map((e) => e.participant);
  }
}

/** 'on', 'muted' or 'off' (not published) for one source of a participant. */
export function sourceState(participant, source) {
  const pub = participant.getPublication(source);
  if (!pub) return 'off';
  return pub.muted ? 'muted' : 'on';
}

/** The name to show: the token's name, else the identity. */
export function displayName(participant) {
  return participant.name || participant.identity;
}

/**
 * A line for the list when someone leaves, from participantLeft's reason.
 * The reasons may grow in later versions, so there is a default.
 */
export function leftNotice(name, reason) {
  switch (reason) {
    case 'left': return `${name} left the call`;
    case 'kicked': return `${name} was removed from the call`;
    case 'banned': return `${name} was removed and cannot rejoin`;
    case 'moderation': return `${name} was removed by moderation`;
    case 'timeout': return `${name} lost their connection`;
    case 'replaced': return `${name} joined again from another device`;
    case 'reconnect': return `${name} left while you were reconnecting`;
    case 'server_restart': return `${name} is reconnecting`;
    case 'account_suspended': return `${name} was disconnected`;
    default: return `${name} left`;
  }
}

/** Words for the connection quality dot, for screen readers and tooltips. */
export const QUALITY = {
  excellent: 'Excellent connection',
  good: 'Good connection',
  poor: 'Poor connection',
  lost: 'Connection lost',
};
