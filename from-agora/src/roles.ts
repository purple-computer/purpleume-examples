import type { Role } from './session';

/**
 * The role a participant joined with, from the token's metadata. In Agora's
 * live mode a page saw the hosts only. Here the audience are participants
 * too, so the server writes the role into the token and every page can tell
 * the stage from the audience. It is information only: the grants decide who
 * may publish.
 */
export function roleOf(metadata: string | undefined): Role | undefined {
  if (!metadata) return undefined;
  try {
    const role = (JSON.parse(metadata) as { role?: unknown }).role;
    return role === 'host' || role === 'audience' ? role : undefined;
  } catch {
    return undefined;
  }
}
