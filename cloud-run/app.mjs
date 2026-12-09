// The routes of the service, on Node's own http module:
//
//   GET  /healthz             200, for the platform
//   POST /token               a connection token for a Firebase user who may enter the room
//   POST /webhooks/purpleume  signed purpleUMe webhooks into Firestore
//   POST /tasks/catch-up      Cloud Scheduler: GET /v1/events since the last run
//
// createApp takes everything from outside (secrets, Firestore, the checks of
// callers), so the tests can run it without Google Cloud.
import { AccessToken, BodyTooLargeError, WebhookSignatureError, readRawBody, verifyWebhookRequest } from '@purpleume/server';

import { bearer } from './auth.mjs';

// Room names: lowercase letters, digits and dashes (also a valid Firestore document id).
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Seconds a token may be used to join; the SDK asks for a new one when it reconnects.
export const TTL = 600;
// The most events one catch-up run handles; the next run continues.
export const CATCH_UP_MAX = 1000;

export function createApp({ apiSecret, webhookSecret, verifyUser, verifyScheduler, store, client, allowedOrigin = '', log = console }) {
  const tokens = apiSecret ? new AccessToken({ apiSecret }) : null;

  /** Stores an event once and updates presence. true when it was new. */
  async function handleEvent(evt, rawBody) {
    if (!(await store.addEvent(evt, rawBody))) return false;
    const room = evt.data?.room?.name;
    const identity = evt.data?.participant?.identity;
    if ((evt.type === 'participant.joined' || evt.type === 'participant.left') && room && identity) {
      await store.setPresence(room, identity, {
        online: evt.type === 'participant.joined',
        at: evt.created,
        reason: evt.data.reason ?? null,
      });
    }
    return true;
  }

  async function token(req) {
    if (!tokens) return [500, { error: 'Set PURPLEUME_API_SECRET on the server' }];
    // purpleume:excerpt start
    // Who is calling: the Firebase ID token the client sends as a Bearer.
    let user;
    try {
      user = await verifyUser(bearer(req.headers.authorization));
    } catch {
      return [401, { error: 'sign in first' }];
    }

    const body = JSON.parse((await readRawBody(req, 4096)).toString('utf8') || '{}');
    const room = String(body.room ?? '').trim().toLowerCase();
    if (!ROOM_RE.test(room)) return [400, { error: 'room: 3 to 40 lowercase letters, digits or dashes' }];

    // Which room: the room's document in Firestore lists who may enter it.
    const access = await store.roomAccess(room, user.uid);
    if (!access) return [403, { error: 'not a member of this room' }];

    const token = tokens.mint({
      room,
      identity: user.uid, // the Firebase uid, the same on every reconnect
      name: user.name?.slice(0, 128),
      ttl: TTL,
      grants: {
        publish: true,
        subscribe: true,
        sources: access.host ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'],
        message: true,
      },
    });
    return [200, { token }];
    // purpleume:excerpt end
  }

  async function webhook(req) {
    if (!webhookSecret) return [500, { error: 'Set PURPLEUME_WEBHOOK_SECRET on the server' }];
    // The exact bytes purpleUMe signed, before anything parses them.
    const raw = await readRawBody(req);
    let evt;
    try {
      evt = verifyWebhookRequest(raw, req.headers, webhookSecret);
    } catch (err) {
      if (err instanceof WebhookSignatureError) {
        log.warn(`rejected a delivery: ${err.message}`);
        return [400, { error: 'invalid signature' }];
      }
      throw err;
    }
    // A repeat of the same id is answered 2xx too, so purpleUMe stops retrying.
    const fresh = await handleEvent(evt, raw.toString('utf8'));
    log.info(`${fresh ? 'stored' : 'duplicate'} ${evt.id} ${evt.type}`);
    return [fresh ? 202 : 200, { ok: true }];
  }

  async function catchUp(req) {
    try {
      await verifyScheduler(bearer(req.headers.authorization));
    } catch {
      return [401, { error: 'only Cloud Scheduler may call this' }];
    }
    if (!client) return [500, { error: 'Set PURPLEUME_API_SECRET on the server' }];
    // From the last run, or the last hour the first time. `since` is
    // inclusive, so the last event comes again and is skipped by its id.
    const since = (await store.getCursor()) ?? new Date(Date.now() - 3600_000).toISOString();
    let seen = 0;
    let added = 0;
    let last;
    for await (const evt of client.events.listAll({ since })) {
      if (await handleEvent(evt, JSON.stringify(evt))) added++;
      last = evt.created;
      if (++seen >= CATCH_UP_MAX) break;
    }
    if (last !== undefined) await store.setCursor(new Date(last * 1000).toISOString());
    log.info(`catch-up since ${since}: ${seen} events, ${added} new`);
    return [200, { since, seen, added }];
  }

  const routes = { '/token': token, '/webhooks/purpleume': webhook, '/tasks/catch-up': catchUp };

  return async function handle(req, res) {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    // CORS for the token route, for a site on another origin (Firebase Hosting).
    const cors = path === '/token' && allowedOrigin && req.headers.origin === allowedOrigin
      ? { 'access-control-allow-origin': allowedOrigin, vary: 'origin' }
      : {};
    const send = (status, body, extra = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors, ...extra });
      res.end(JSON.stringify(body));
    };
    try {
      if (path === '/healthz') return send(200, { ok: true });
      const route = routes[path];
      if (!route) return send(404, { error: 'not found' });
      if (req.method === 'OPTIONS' && path === '/token') {
        return send(204, {}, { 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600' });
      }
      if (req.method !== 'POST') return send(405, { error: 'use POST' }, { allow: 'POST' });
      const [status, body] = await route(req);
      send(status, body);
    } catch (err) {
      if (err instanceof BodyTooLargeError) return send(413, { error: 'body too large' });
      if (err instanceof SyntaxError) return send(400, { error: 'the body is not JSON' });
      log.error(err);
      send(500, { error: 'internal error' });
    }
  };
}
