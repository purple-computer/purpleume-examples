// The event itself: the talks on the main stage and the sponsor booths. A
// stand-in for your database or CMS. Shared by the server and the browser:
// no secrets here.

export type Role = 'speaker' | 'staff' | 'attendee';

export interface Talk {
  /** Local time of the event, as printed on the agenda. */
  time: string;
  title: string;
  speaker: string;
}

export interface Booth {
  /** Part of the room name and of the URL; never taken from the browser as a room name. */
  id: string;
  sponsor: string;
  pitch: string;
}

export const AGENDA: Talk[] = [
  { time: '09:30', title: 'Opening keynote', speaker: 'Mara Lindqvist' },
  { time: '10:30', title: 'Shipping video features without a media team', speaker: 'Kenji Watanabe' },
  { time: '11:30', title: 'Expo hall break: visit the booths', speaker: '' },
  { time: '12:30', title: 'Edge networks in practice', speaker: 'Priya Raman' },
  { time: '13:30', title: 'Closing panel', speaker: 'All speakers' },
];

export const BOOTHS: Booth[] = [
  { id: 'acme-cloud', sponsor: 'Acme Cloud', pitch: 'Hosting for real-time apps. Ask us about credits.' },
  { id: 'datapipe', sponsor: 'Datapipe', pitch: 'Streaming analytics. Live demo every half hour.' },
  { id: 'devtools-co', sponsor: 'DevTools Co.', pitch: 'Debuggers and profilers. Talk to an engineer.' },
];

/** Where an attendee can be: the main stage or one booth. */
export type Target = 'stage' | `booth:${string}`;

export function boothOf(target: string): Booth | undefined {
  return target.startsWith('booth:') ? BOOTHS.find((b) => b.id === target.slice(6)) : undefined;
}

/** The identity starts with the role, so every page can tell speakers and staff apart. */
export function identityOf(role: Role, id: string): string {
  return `${role}-${id}`;
}

export function roleOf(identity: string): Role {
  return identity.startsWith('speaker-') ? 'speaker' : identity.startsWith('staff-') ? 'staff' : 'attendee';
}

/** An announcement the server sends on the topic "announce". */
export interface Announcement {
  text: string;
  at: number;
}

export const MAX_ANNOUNCEMENT = 200;
export const MAX_CHAT = 500;
