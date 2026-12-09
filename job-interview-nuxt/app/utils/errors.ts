// A sentence for a caught error. Kept apart from the SDK so that the pages
// rendered on the server can use it without loading @purpleume/rtc.

/** The route's JSON { error } for a $fetch error, the SDK's code for a PurpleumeError. */
export function describeError(err: unknown): string {
  // $fetch errors carry the route's JSON answer in data.
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error) return data.error;
  // The SDK's errors (PurpleumeError) carry a code.
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'limit_exceeded') return 'This interview room is full for the plan of the account that runs it.';
  if (code === 'device_permission_denied') return 'Allow the camera and microphone for this site.';
  // `reason` is the server's finer reason, for example free_allowance_exhausted.
  const reason = (err as { reason?: unknown }).reason;
  if (typeof code === 'string') return `${code}${typeof reason === 'string' ? ` (${reason})` : ''}: ${(err as Error).message}`;
  return err instanceof Error ? err.message : String(err);
}
