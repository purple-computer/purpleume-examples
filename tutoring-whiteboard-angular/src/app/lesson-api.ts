// The two calls to the server's api/ functions, with HttpClient. The API key
// secret stays on the server; the page holds only a token, the lesson link
// and a "seat" that brings it back as the same participant on reconnect.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type Role = 'tutor' | 'student';

/** What the server answered for a lesson link. */
export interface Seat {
  readonly link: string;
  readonly name: string;
  readonly room: string;
  readonly role: Role;
  readonly identity: string;
  readonly seat: string;
  readonly token: string;
}

/** The link shape api/_lib.js makes: room, role, expiry, signature. */
export const LINK_RE = /^lesson-[0-9a-f]{12}\.(tutor|student)\.\d{10}\.[\w-]{43}$/;

/** The lesson link in a URL fragment such as "lesson=...", or null. */
export function linkFromFragment(fragment: string | null): string | null {
  const link = new URLSearchParams(fragment ?? '').get('lesson');
  return link && LINK_RE.test(link) ? link : null;
}

/** The address to send to the student. The fragment never reaches a server. */
export const pageLink = (link: string) => `${location.origin}/lesson#lesson=${link}`;

/** The server's error message, or a short description. */
export function messageOf(err: unknown): string {
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `HTTP ${err.status}`;
  return err instanceof Error ? err.message : String(err);
}

@Injectable({ providedIn: 'root' })
export class LessonApi {
  readonly #http = inject(HttpClient);

  /** The tutor opens a lesson: a link for the tutor and one for the student. */
  openLesson(passcode: string): Promise<{ room: string; tutor: string; student: string }> {
    return firstValueFrom(this.#http.post<{ room: string; tutor: string; student: string }>('/api/lesson', { passcode }));
  }

  /** The first token for a link; with a seat, a fresh token for the same participant. */
  async token(link: string, name: string, seat?: string): Promise<Seat> {
    const r = await firstValueFrom(this.#http.post<Omit<Seat, 'link' | 'name'>>('/api/token', { link, name, seat }));
    return { ...r, link, name };
  }
}
