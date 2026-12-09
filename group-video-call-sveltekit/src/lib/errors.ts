// A sentence for a caught error, by the SDK's code when it has one.

export function describeError(err: unknown): string {
  // The SDK's errors (PurpleumeError) carry a code.
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'limit_exceeded') return 'This meeting is full for the plan of the account that runs it.';
  if (code === 'device_permission_denied') return 'Allow the camera and microphone (and screen sharing) for this site.';
  if (typeof code === 'string') return `${code}: ${(err as Error).message}`;
  return err instanceof Error ? err.message : String(err);
}
