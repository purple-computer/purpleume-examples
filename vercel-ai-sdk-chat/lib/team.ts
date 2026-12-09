// Who may join, and the room. Replace the passcode with your own sign-in.
import { timingSafeEqual } from 'node:crypto';

export interface Session {
  id: string;
  name: string;
}

/** One room per deployment. Set CHAT_ROOM to use another name. */
export function roomName(): string {
  return process.env.CHAT_ROOM || 'team';
}

/** The identity in the room: the people in the chat are `person-...`. */
export function identityOf(session: Session): string {
  return `person-${session.id}`;
}

/**
 * True when the passcode is TEAM_PASSCODE. Without the variable, or with one
 * shorter than 12 characters, nobody can join: every question costs you a
 * model call.
 */
export function teamPasscode(given: string): boolean {
  const want = process.env.TEAM_PASSCODE;
  if (!want || want.length < 12) {
    console.error('Set TEAM_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The client's address as the hosting platform reports it ("" on your computer). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : '';
}
