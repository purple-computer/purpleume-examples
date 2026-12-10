// The party's playback, kept in step through room messages: the rules and the
// messages of the web page (../watch-party/src/playback.ts), so phones and
// browsers in one party move together. Pure functions, tested in Node.
//
// Every command describes the whole state (playing or paused, at which
// position), never a change: a lost or repeated message cannot leave a
// player in a wrong state, and the latest command is the truth.

/** Messages about playback go on their own topic; reactions on another. */
export const PLAYBACK_TOPIC = 'playback';
export const REACTION_TOPIC = 'reaction';
export const REACTIONS = ['👏', '😂', '😮', '❤️', '👍'] as const;
/** A player further than this from the party's position jumps back into line. */
export const MAX_DRIFT_SECONDS = 1;

export interface PlaybackState {
  readonly playing: boolean;
  /** Seconds into the video. */
  readonly position: number;
}

/** A state, and when (Date.now() of this phone) it was true. */
export interface Anchored {
  readonly state: PlaybackState;
  readonly at: number;
}

export type PlaybackMessage =
  /** `reply`: the answer to a late joiner's hello, sent to that joiner only. */
  | { readonly t: 'state'; readonly playing: boolean; readonly position: number; readonly reply?: boolean }
  /** A late joiner asks for the current state. */
  | { readonly t: 'hello' };

export const START: PlaybackState = { playing: false, position: 0 };

export function encode(message: PlaybackMessage): string {
  if (message.t === 'hello') return '{"t":"hello"}';
  const position = Math.round(message.position * 1000) / 1000;
  return JSON.stringify(message.reply ? { t: 'state', playing: message.playing, position, reply: true } : { t: 'state', playing: message.playing, position });
}

/** A message of another participant, checked, or null: payloads come from other phones and browsers. */
export function decode(payload: string): PlaybackMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  const o = m as Record<string, unknown>;
  if (o.t === 'hello') return { t: 'hello' };
  if (o.t === 'state' && typeof o.playing === 'boolean' && typeof o.position === 'number' && Number.isFinite(o.position) && o.position >= 0) {
    return o.reply === true ? { t: 'state', playing: o.playing, position: o.position, reply: true } : { t: 'state', playing: o.playing, position: o.position };
  }
  return null;
}

/** Where the video should be now. A message takes a moment to arrive; within a second that does not matter. */
export function expectedPosition(anchored: Anchored, now: number, duration = Infinity): number {
  const { state, at } = anchored;
  const position = state.playing ? state.position + (now - at) / 1000 : state.position;
  return Math.min(Math.max(position, 0), duration);
}

/** The seek that brings a player back into line, or null when it is close enough. */
export function correction(current: number, anchored: Anchored, now: number, duration = Infinity): number | null {
  const want = expectedPosition(anchored, now, duration);
  return Math.abs(current - want) > MAX_DRIFT_SECONDS ? want : null;
}

/**
 * Whether to apply a state. Commands always are. Replies to a hello come from
 * everyone already in step, and only the first one counts: a participant who
 * left without a word (a closed laptop) stays in the list for a while and
 * never answers, so no single answerer is relied on.
 */
export function accept(message: { reply?: boolean }, inStep: boolean): boolean {
  return !message.reply || !inStep;
}

/** The microphone while the film plays: muted when the person chose so, unless they hold Talk. */
export function micMuted(playing: boolean, muteWhilePlaying: boolean, holdingTalk: boolean, mutedByChoice: boolean): boolean {
  if (holdingTalk) return false;
  return mutedByChoice || (playing && muteWhilePlaying);
}
