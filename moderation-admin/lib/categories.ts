// Shared by the server and the pages.
import type { ModerationAction, ModerationCategory, ModerationIncident } from '@purpleume/server';

export const CATEGORIES: readonly ModerationCategory[] = ['sexual', 'violence', 'dangerous'];
export const ACTIONS: readonly ModerationAction[] = ['notify', 'blur', 'block', 'disconnect'];

export type IncidentFilter = { category?: string; action?: string };

/** The REST API filters incidents by room and time; category and action are filtered here, among the incidents loaded. */
export function filterIncidents(list: ModerationIncident[], f: IncidentFilter): ModerationIncident[] {
  return list.filter((i) => (!f.category || i.category === f.category) && (!f.action || i.action === f.action));
}
