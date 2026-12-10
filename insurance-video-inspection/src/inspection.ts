// The parts of the inspection screen without React Native: reading the code
// from what the customer pasted or the link that opened the app, the
// guidance text, and the note about a weak connection. The tests run it in
// Node.

/** The scheme the app opens (AndroidManifest.xml, ios/VideoInspection/Info.plist). */
export const APP_LINK = 'videoinspection://inspection#';

/**
 * The inspection code from a link (`videoinspection://inspection#<code>`) or
 * from the code itself, pasted with or without spaces and line breaks.
 * Undefined when it cannot be a code.
 */
export function codeFrom(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  let t = text.replace(/\s+/g, '');
  const hash = t.indexOf('#');
  if (t.startsWith('videoinspection:')) t = hash >= 0 ? t.slice(hash + 1) : '';
  try {
    t = decodeURIComponent(t);
  } catch {
    return undefined;
  }
  return /^[\w-]{1,2048}\.[\w-]{43}$/.test(t) ? t : undefined;
}

/** The adjuster's guidance as the phone shows it: plain text, one line, at most 120 characters. */
export function guidanceText(payload: string): string {
  return payload.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** How long a piece of guidance stays on the screen. */
export const GUIDANCE_MS = 12_000;

export type Quality = 'excellent' | 'good' | 'poor' | 'lost';

/** The note for the customer when the connection is weak, or undefined. */
export function connectionNote(quality: Quality, reconnecting: boolean): string | undefined {
  if (reconnecting) return 'Connection lost. Reconnecting...';
  if (quality === 'poor' || quality === 'lost') return 'Weak connection: move nearer to your Wi-Fi router, or switch to mobile data.';
  return undefined;
}
