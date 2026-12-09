// A message for a caught error. Kept apart from the SDK so that the pages
// rendered on the server can use it too: it reads the SDK's error code
// without importing the SDK.

/** A message for an error of the SDK (by its code) or of $fetch (the route's JSON answer). */
export function describeError(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if ((err as Error | null)?.name === 'PurpleumeError' && typeof code === 'string') {
    if (code === 'device_permission_denied') return 'Allow the camera and microphone for this site, then reload the page.';
    if (code === 'unauthorized' || code === 'invalid_token') return 'The token was refused. Check PURPLEUME_API_SECRET on the server.';
    return `${code}: ${(err as Error).message}`;
  }
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error) return data.error;
  return err instanceof Error ? err.message : String(err);
}
