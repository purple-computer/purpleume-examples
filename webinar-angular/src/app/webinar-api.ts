// The calls to the server's api/ functions, with HttpClient. The API key
// secret stays on the server; the page holds a session cookie it cannot read
// (HttpOnly) and the token the server makes for it.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import type { Incoming, Role, StageQuestion } from './qa';

export interface Session {
  readonly role: Role;
  readonly name: string;
  readonly identity: string;
}

export interface Attendee {
  readonly identity: string;
  readonly name?: string;
  readonly seconds: number;
  readonly present: boolean;
}

/** The server's error message, or a short description. */
export function messageOf(err: unknown): string {
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `HTTP ${err.status}`;
  return err instanceof Error ? err.message : String(err);
}

/** The page of a role. */
export const homeOf = (role: Role) => (role === 'presenter' ? '/stage' : '/watch');

@Injectable({ providedIn: 'root' })
export class WebinarApi {
  readonly #http = inject(HttpClient);
  #session: Promise<Session | null> | undefined;

  /** Who this visitor is, asked once per page load; null before joining. */
  session(): Promise<Session | null> {
    return (this.#session ??= firstValueFrom(this.#http.get<Session>('/api/session')).catch(() => null));
  }

  async join(name: string, passcode: string): Promise<Role> {
    const r = await firstValueFrom(this.#http.post<{ role: Role }>('/api/join', { name, passcode: passcode || undefined }));
    this.#session = undefined; // the cookie changed
    return r.role;
  }

  async token(): Promise<string> {
    return (await firstValueFrom(this.#http.post<{ token: string }>('/api/token', {}))).token;
  }

  async stage(): Promise<StageQuestion[]> {
    return (await firstValueFrom(this.#http.get<{ questions: StageQuestion[] }>('/api/stage'))).questions;
  }

  approve(q: Incoming): Promise<unknown> {
    return firstValueFrom(this.#http.post('/api/stage', q));
  }

  vote(key: string): Promise<unknown> {
    return firstValueFrom(this.#http.post('/api/vote', { key }));
  }

  async attendance(): Promise<Attendee[]> {
    return (await firstValueFrom(this.#http.get<{ attendees: Attendee[] }>('/api/attendance'))).attendees;
  }
}
