// POST /api/token {"account", "call", "name", "seat"?} with the member passcode as a
// Bearer token: a connection token for the room "<account>:<call>", only when
// that account has an active Stripe subscription.
import { randomUUID } from 'node:crypto';

import { accountOf, ACCOUNT_RE, CALL_RE, hasActiveSubscription, roomFor } from '../lib/billing.js';
import { accessToken, accounts, memberPasscode } from '../lib/config.js';
import { allow, clientIp, ConfigError, json, readJson, same } from '../lib/http.js';
import { identityOf, seatFor } from '../lib/seat.js';

export const NAME_MAX = 40;

/** The checked input, or an error message. */
export function parse(body) {
  const account = typeof body?.account === 'string' ? body.account.trim() : '';
  const call = typeof body?.call === 'string' ? body.call.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ACCOUNT_RE.test(account)) return { error: 'account: 2 to 20 lowercase letters or digits' };
  if (!CALL_RE.test(call)) return { error: 'call: 2 to 63 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return { error: `name: 1 to ${NAME_MAX} characters` };
  return { account, call, name, seat: body.seat ?? undefined };
}

export async function POST(request) {
  if (!allow(`token:${clientIp(request)}`, 20, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  try {
    // The passcode stands in for your sign-in. In your application, take the
    // account from the signed-in user's session instead of from the body.
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, memberPasscode())) return json({ error: 'member passcode required' }, 401);

    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);
    const customer = accounts().get(input.account);
    if (!customer) return json({ error: 'no such account' }, 404);
    if (!(await hasActiveSubscription(customer))) return json({ error: 'this account has no active subscription' }, 402);

    const room = roomFor(input.account, input.call);
    if (accountOf(room) !== input.account) return json({ error: 'call: not a room name' }, 400);
    // A new identity per call; a reconnect brings its seat back and keeps it.
    const kept = input.seat === undefined ? null : identityOf(room, input.seat);
    if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
    const identity = kept ?? `member-${randomUUID()}`;
    const token = accessToken().mint({
      room,
      identity,
      name: input.name,
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token, room, identity, seat: seatFor(room, identity) });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err?.type?.startsWith?.('Stripe')) {
      console.error('Stripe:', err.message);
      return json({ error: 'the subscription could not be checked, try again' }, 502);
    }
    throw err;
  }
}
