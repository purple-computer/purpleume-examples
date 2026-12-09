// POSTs to the functions in api/ with HttpClient. Answers with the status and
// the JSON body instead of throwing, because the pages act on 401 and 409.
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Answer<T> {
  readonly ok: boolean;
  readonly status: number;
  readonly body: Partial<T> & { error?: string };
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  readonly #http = inject(HttpClient);

  async post<T = Record<string, never>>(path: string, body: unknown = null): Promise<Answer<T>> {
    try {
      const res = await firstValueFrom(this.#http.post<T>(path, body, { observe: 'response' }));
      return { ok: true, status: res.status, body: res.body ?? {} };
    } catch (err) {
      if (!(err instanceof HttpErrorResponse)) throw err;
      const error = (err.error as { error?: string } | null)?.error ?? `The server answered ${err.status}.`;
      return { ok: false, status: err.status, body: { error } as Answer<T>['body'] };
    }
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
