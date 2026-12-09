// Shared by the server and the browser: no secrets here.

export const LANGUAGES: Record<string, string> = {
  en: 'English',
  ja: 'Japanese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  zh: 'Chinese',
  ko: 'Korean',
  pt: 'Portuguese',
};

export function isLanguage(code: unknown): code is string {
  return typeof code === 'string' && code in LANGUAGES;
}

/** What the match route answers once two people are paired. */
export interface Pairing {
  room: string;
  partner: { name: string; speaks: string; learns: string };
  /** Unix milliseconds, on the server's clock. */
  startAt: number;
  switchAt: number;
  endAt: number;
  /** The server's clock when it answered, so both pages count the same time. */
  now: number;
  /** The language of the first half and of the second (the same for a one-way match). */
  first: string;
  second: string;
}

/** A cue the server sends to both partners (topic "cue"). */
export interface Cue {
  kind: 'switch' | 'end';
  /** For switch: the language to speak from now on. */
  language?: string;
}
