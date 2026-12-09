// POST /token {"room": "..."}: a purpleUMe connection token for the signed-in
// caller, as a Lambda function behind an API Gateway HTTP API.
//
// The HTTP API's JWT authorizer (Cognito, Auth0 or any OIDC issuer, see
// template.yaml) has already checked the caller's ID or access token before
// this code runs; the verified claims are in event.requestContext. The
// function decides the room and the grants from them and signs the token
// locally, without a request to purpleUMe.
import { AccessToken, isValidIdentity } from '@purpleume/server';

import { loadSecret } from './secrets.mjs';

// Room names this endpoint accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Seconds a token may be used to join. People in the call stay connected
// after it expires; the SDK calls getToken (this function) again to reconnect.
export const TTL = 600;
// The group of hosts, and the group of people who only watch.
export const HOSTS = 'hosts';
export const VIEWERS = 'viewers';

/**
 * The caller's groups. API Gateway passes JWT claims as strings: a list such
 * as cognito:groups arrives as "[hosts viewers]".
 */
export function groupsOf(claims) {
  const raw = claims['cognito:groups'] ?? claims.groups ?? '';
  if (Array.isArray(raw)) return raw.map(String);
  return String(raw).replace(/^\[|\]$/g, '').split(/[\s,]+/).filter(Boolean);
}

// purpleume:excerpt start
/** Who may enter which room, and with which grants; null when not at all. */
export function grantsFor(groups, room) {
  const host = groups.includes(HOSTS);
  // Rooms whose name starts with staff- are for hosts only.
  if (room.startsWith('staff-') && !host) return null;
  if (host) return { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true };
  if (groups.includes(VIEWERS)) return { publish: false, subscribe: true, message: false };
  return { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true };
}

export function makeHandler({ apiSecret = () => loadSecret('PURPLEUME_API_SECRET_ARN', 'PURPLEUME_API_SECRET') } = {}) {
  const signer = lazySigner(apiSecret);
  return async function handler(event) {
    const claims = event.requestContext?.authorizer?.jwt?.claims;
    // Without the authorizer in front, nobody is signed in: refuse.
    if (!claims?.sub || !isValidIdentity(claims.sub)) return json(401, { error: 'sign in first' });

    const room = String(parseBody(event)?.room ?? '').trim().toLowerCase();
    if (!ROOM_RE.test(room)) return json(400, { error: 'room: 3 to 40 lowercase letters, digits or dashes' });
    const grants = grantsFor(groupsOf(claims), room);
    if (!grants) return json(403, { error: 'this room is for hosts' });

    const tokens = await signer();
    if (!tokens) return json(500, { error: 'the token endpoint is not configured' });
    const token = tokens.mint({
      room,
      identity: claims.sub, // the user id from the JWT, the same on every reconnect
      name: String(claims.name ?? claims['cognito:username'] ?? '').slice(0, 128) || undefined,
      ttl: TTL,
      grants,
    });
    return json(200, { token });
  };
}
// purpleume:excerpt end

// The signer, made once per container: warm invocations reuse it. null (and
// a log line) when the secret cannot be read; the next invocation tries again.
function lazySigner(apiSecret) {
  let signer;
  return async () => {
    try {
      return (signer ??= new AccessToken({ apiSecret: await apiSecret() }));
    } catch (err) {
      console.error(`purpleUMe API key secret: ${err.message}`);
      return null;
    }
  };
}

function parseBody(event) {
  if (!event.body) return null;
  try {
    return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body);
  } catch {
    return null;
  }
}

function json(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) };
}

export const handler = makeHandler();
