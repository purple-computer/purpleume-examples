// Panel chat and the recorder's identity: used by the pages and by the server
// routes (Nuxt auto-imports shared/utils into both), so nothing here may
// import server code.

export const PANEL_TOPIC = 'panel';
export const RECORDER_IDENTITY = 'recorder';

export const isInterviewer = (identity: string) => identity.startsWith('interviewer-');

/**
 * The identities a panel line goes to: the other interviewers, at most 16
 * (the limit of `to`). Never an empty list: a message without `to` would go
 * to everyone, the candidate included.
 */
export function panelRecipients(identities: readonly string[], me: string): string[] | null {
  const to = identities.filter((id) => isInterviewer(id) && id !== me).slice(0, 16);
  return to.length ? to : null;
}

export const CRITERIA = ['Communication', 'Problem solving', 'Role knowledge', 'Collaboration'] as const;
export type Criterion = (typeof CRITERIA)[number];
