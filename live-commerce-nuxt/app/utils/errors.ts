/** The route's JSON { error } for a $fetch error, or the error's message. */
export function describeError(err: unknown): string {
  // $fetch errors carry the route's JSON answer in data.
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error) return data.error;
  return err instanceof Error ? err.message : String(err);
}
