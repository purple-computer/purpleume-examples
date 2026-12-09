import { HttpErrorResponse } from '@angular/common/http';

/** The server's {"error": "..."} sentence, or the status. */
export function serverError(err: unknown): string {
  if (err instanceof HttpErrorResponse) return (err.error as { error?: string } | null)?.error ?? `The server answered ${err.status}.`;
  return err instanceof Error ? err.message : String(err);
}
