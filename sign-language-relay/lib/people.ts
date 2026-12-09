// The coordinator's signed cookie. The three people of a call need none: the
// random code of their link is what lets them in, with the role it names.
import { sessionOf } from './session';

export const HOST_COOKIE = 'slr-host';

export function isHost(request: Request): boolean {
  return sessionOf<{ role: string }>(request, HOST_COOKIE)?.role === 'host';
}
