// Who may join which room, and who may also send camera and microphone. In
// your app this is a room_access table next to the Auth.js tables, keyed by
// the user id; here it is a list keyed by e-mail, so that a GitHub account
// can be given access too.

export type Room = { id: string; title: string };
export type Access = { room: string; email: string; publish: boolean };

export const ROOMS: readonly Room[] = [
  { id: 'design-review', title: 'Design review' },
  { id: 'board', title: 'Board meeting' },
];

export const ROOM_ACCESS: readonly Access[] = [
  { room: 'design-review', email: 'ada@example.com', publish: true },
  { room: 'design-review', email: 'bob@example.com', publish: true },
  { room: 'design-review', email: 'cyd@example.com', publish: false },
  { room: 'board', email: 'ada@example.com', publish: true },
];

export const roomById = (id: string) => ROOMS.find((r) => r.id === id);

/** The access row of a user for a room, or undefined. */
export function accessOf(email: string | null | undefined, room: string): Access | undefined {
  const e = email?.trim().toLowerCase();
  return e ? ROOM_ACCESS.find((a) => a.room === room && a.email === e) : undefined;
}

/** The rooms a user may join, for the home page. */
export function roomsOf(email: string | null | undefined): (Room & { publish: boolean })[] {
  return ROOMS.flatMap((r) => {
    const a = accessOf(email, r.id);
    return a ? [{ ...r, publish: a.publish }] : [];
  });
}
