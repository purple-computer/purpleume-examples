// Panel chat: for the interviewers in the room only. Loaded by the pages and
// by the tests in tests/js, so nothing here may use the browser or Node.

export const PANEL_TOPIC = 'panel';
export const RECORDER_IDENTITY = 'recorder';

export const isInterviewer = (identity) => identity.startsWith('interviewer-');

/**
 * The identities a panel line goes to: the other interviewers, at most 16
 * (the limit of `to`). Never an empty list: a message without `to` would go
 * to everyone, the candidate included.
 */
export function panelRecipients(identities, me) {
  const to = identities.filter((id) => isInterviewer(id) && id !== me).slice(0, 16);
  return to.length ? to : null;
}
