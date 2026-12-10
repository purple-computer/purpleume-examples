/** Longest display name a student can give, in characters. */
export const MAX_NAME_LENGTH = 40;

/**
 * A student's display name as the class will see it: control characters
 * removed, spaces collapsed, at most MAX_NAME_LENGTH characters. Empty when
 * nothing usable is left. Pages show it as text, never as HTML.
 */
export function cleanName(input: unknown): string {
  if (typeof input !== 'string') return '';
  const text = input
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...text].slice(0, MAX_NAME_LENGTH).join('').trim();
}
