// Pieces shared by the teacher's and the students' views: tokens for the SDK,
// one connection at a time, sending messages, the microphone. Only the class
// views use it, and they connect in onMount, in the browser.
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { ConnectOptions, RoomEventName } from '@purpleume/rtc';

/** The room object changes in place. These are the events after which the page has something new to show. */
export const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
  'messagesState',
];

/** A line of the chat. */
export type Line = { id: number; who: string; text: string; mine: boolean };

/** POSTs to a server route with the session cookie. */
export function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** With getToken, the SDK can fetch a new token when it has to reconnect. */
export async function getToken(): Promise<string> {
  const res = await post('/api/token');
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body.token;
}

/**
 * Connects to one room at a time. Two connections with the same identity
 * replace each other, so a join waits until the one before it has connected
 * (or failed), and a room that is no longer wanted by then is left before the
 * next join starts.
 */
export class ConnectQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** The room, or null when `wanted()` turned false meanwhile. */
  connect(options: ConnectOptions, wanted: () => boolean): Promise<Room | null> {
    const run = this.last.then(async () => {
      if (!wanted()) return null;
      const room = await Room.connect(await getToken(), { ...options, getToken });
      if (wanted()) return room;
      await room.disconnect();
      return null;
    });
    this.last = run.catch(() => null);
    return run;
  }
}

/**
 * Sends a message. Right after the messages channel opens, a send can still
 * answer `not_connected`; it is tried again for a few seconds.
 */
export async function send(room: Room, payload: string, options: { topic: string; to?: string }): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await room.sendMessage(payload, options);
      return;
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected') || attempt >= 5) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

export function message(err: unknown): string {
  if (err instanceof PurpleumeError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
export function moderationPaused(room: Room | null): boolean {
  if (!room) return false;
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused' || p.getPublication('screen')?.moderation === 'paused');
}

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

export const MUTED_BY_TEACHER = 'The teacher has muted your microphone.';

/**
 * Mutes or unmutes your microphone. Returns what to tell the user when it did
 * not work, or an empty string.
 */
export async function toggleMicrophone(room: Room): Promise<string> {
  const mic = room.localParticipant.getPublication('microphone');
  if (!mic) return '';
  try {
    await room.localParticipant.setMuted('microphone', !mic.muted);
    return '';
  } catch (err) {
    // The server has muted the microphone (the teacher stopped you speaking):
    // only the server can lift that, so unmuting is refused.
    if (err instanceof PurpleumeError && err.code === 'forbidden') return MUTED_BY_TEACHER;
    return `Microphone: ${message(err)}`;
  }
}

/** What the speak message from the server says, as a note for the student. */
export function speakNote(payload: string): string {
  try {
    return JSON.parse(payload).allowed === true ? 'The teacher let you speak.' : 'The teacher stopped you speaking.';
  } catch {
    return '';
  }
}
