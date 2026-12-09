// The study rooms. In your app they may come from a database; what matters is
// that the token route only mints for rooms on this list.
export const ROOMS: Record<string, string> = {
  library: 'Quiet library',
  pomodoro: 'Pomodoro hall',
  'night-owls': 'Night owls',
};

/** The purpleUMe room of a study room id, or null for an id not on the list. */
export function roomOf(id: unknown): string | null {
  return typeof id === 'string' && Object.hasOwn(ROOMS, id) ? `study-${id}` : null;
}

/** The goal line someone shows under their tile: one line, at most 60 characters. */
export function cleanGoal(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}
