// Shared by the server and the browser: no secrets here.

export const REASONS = {
  harassment: 'Harassment or hate',
  sexual: 'Sexual content',
  violence: 'Violence or threats',
  spam: 'Spam or scam',
  other: 'Something else',
} as const;
export type Reason = keyof typeof REASONS;

/** Different people in one room whose reports remove someone at once, before review. */
export const AUTO_REMOVE_REPORTS = 3;

/** Room names people may type: letters, digits and dashes. */
export function isRoomName(s: unknown): s is string {
  return typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(s);
}
