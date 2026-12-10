// Which screen the phone shows for a call, and what it says when a call
// ends. Plain functions, so the tests run without a room.
import type { CallView } from './api';

export type Screen = 'matches' | 'incoming' | 'outgoing' | 'inCall';

/** The screen for the latest call. An ended call goes back to the list of matches. */
export function screenFor(call: CallView | null): Screen {
  if (!call || call.state === 'ended') return 'matches';
  if (call.state === 'active') return 'inCall';
  return call.incoming ? 'incoming' : 'outgoing';
}

/** Why a call ended, from your side. Null when there is nothing to say (you ended it yourself). */
export function endedMessage(call: CallView): string | null {
  const name = call.peer.name;
  if (call.endedByMe && call.reason !== 'reported') return null;
  switch (call.reason) {
    case 'canceled':
      return call.incoming ? `Missed call from ${name}.` : null;
    case 'declined':
      return call.incoming ? null : `${name} declined the call.`;
    case 'missed':
      return call.incoming ? `Missed call from ${name}.` : `${name} did not answer.`;
    case 'hung_up':
      return `${name} hung up.`;
    case 'lost':
      return `The call with ${name} was lost.`;
    case 'reported':
      return call.endedByMe ? `You reported ${name}. They cannot call you again.` : 'The call ended.';
    case 'moderation':
      return 'The call ended: moderation flagged a video.';
    default:
      return 'The call ended.';
  }
}

/** What the server said when a call could not start. */
export function callError(serverError: string, name: string): string {
  if (serverError === 'busy') return `${name} is in another call, or you are.`;
  if (serverError === 'blocked') return `You cannot call ${name}.`;
  return serverError;
}

/** Whether a poll shows that the call we were looking at has just ended. */
export function justEnded(before: CallView | null, now: CallView | null): boolean {
  return !!before && !!now && before.id === now.id && before.state !== 'ended' && now.state === 'ended';
}
