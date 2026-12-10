// What the app says about errors. Type imports only, so the tests run it in Node.

/** An error of the SDK (a PurpleumeError, with its code) or of the event server, in a sentence. */
export function describeError(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown; reason?: unknown } | null;
  switch (e?.code) {
    case 'limit_exceeded':
      return e.reason === 'spending_limit'
        ? 'The event is not available: the account reached its monthly spending limit.'
        : 'The room is full for the plan of the account that runs the event.';
    case 'device_permission_denied':
      return 'Allow the camera and the microphone for this app in the system settings: the talent wants to see you.';
    case 'device_not_found':
      return 'No camera on this device. The talent hears you but cannot see you.';
  }
  if (typeof e?.code === 'string') return `${e.code}: ${String(e.message)}`;
  return err instanceof Error ? err.message : String(err);
}
