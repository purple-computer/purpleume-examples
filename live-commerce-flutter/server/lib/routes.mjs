// The server's routes, written against the web's Request and Response so the
// same code runs as Vercel Functions (api/) and as a Node server (server.mjs)
// on your computer, Railway or any container host.
import { randomBytes } from 'node:crypto';

import { bearer, cleanText, clientIp, ConfigError, json, readJson } from './http.mjs';
import { kv } from './kv.mjs';
import { accessToken, notFound, rest } from './purpleume.mjs';
import { readSession, signSession } from './session.mjs';
import { addComment, currency, endShow, feature, feed, hostPasscode, identityOf, order, overLimit, pin, PRODUCTS, roomName, startShow } from './shop.mjs';

/** Seconds a token is valid for joining. The SDK asks again through getToken when it reconnects. */
export const TOKEN_TTL = 600;

// POST /api/join {"name", "passcode"?}: with the host passcode you host,
// without one you watch. Answers the session the app sends from then on.
async function join(request, store) {
  const body = await readJson(request);
  const name = cleanText(body.name, 40);
  if (!name) return json({ error: 'enter your name' }, 400);
  const passcode = typeof body.passcode === 'string' ? body.passcode : '';
  if (passcode && !hostPasscode(passcode)) {
    if (await overLimit(store, `passcode:${clientIp(request) || 'unknown'}`, 10, 600)) return json({ error: 'too many tries, wait ten minutes' }, 429);
    return json({ error: 'wrong host passcode' }, 403);
  }
  const session = { id: randomBytes(6).toString('hex'), name, role: passcode ? 'host' : 'viewer' };
  return json({
    session: signSession(session),
    role: session.role,
    identity: identityOf(session),
    name,
    // The host's product strip. Prices are in the currency's smallest unit.
    products: session.role === 'host' ? PRODUCTS.map(({ id, name: n, price }) => ({ id, name: n, price, currency: currency() })) : [],
  });
}

// POST /api/token: a token for the show's room. The host goes on camera;
// viewers watch, with publish: false.
async function token(session, store) {
  const host = session.role === 'host';
  if (host) await startShow(store);
  const t = accessToken().mint({
    room: roomName(),
    identity: identityOf(session),
    name: session.name,
    ttl: TOKEN_TTL,
    // Written out: a token without grants allows everything. The Flutter SDK
    // sends no room messages: comments go through this server.
    grants: host
      ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false }
      : { publish: false, subscribe: true, sources: [], message: false },
  });
  return json({ token: t });
}

const routes = {
  'GET /api/feed': async (request, session, store) => {
    const after = Number(new URL(request.url).searchParams.get('after') ?? 0);
    return json(await feed(store, Number.isFinite(after) ? after : 0));
  },

  'POST /api/token': (request, session, store) => token(session, store),

  'POST /api/show': async (request, session, store) => {
    if (session.role !== 'host') return json({ error: 'only the host shows products' }, 403);
    const card = await feature(store, (await readJson(request)).productId);
    return card ? json({ card }) : json({ error: 'no such product' }, 404);
  },

  'POST /api/comment': async (request, session, store) => {
    const text = cleanText((await readJson(request)).text, 200);
    if (!text) return json({ error: 'write something' }, 400);
    if (await overLimit(store, `comment:${identityOf(session)}`, 10, 30)) return json({ error: 'slow down' }, 429);
    return json({ comment: await addComment(store, session, text) });
  },

  'POST /api/pin': async (request, session, store) => {
    if (session.role !== 'host') return json({ error: 'only the host pins comments' }, 403);
    const pinned = await pin(store, Number((await readJson(request)).commentId));
    return pinned ? json({ pinned }) : json({ error: 'no such comment' }, 404);
  },

  // POST /api/buy {"productId"}: Buy on the card. This demo takes the order at
  // once; in your app, start your checkout here and count the sale from the
  // payment's webhook instead.
  'POST /api/buy': async (request, session, store) => {
    const productId = (await readJson(request)).productId;
    // Only the product on screen can be bought from the stream.
    if ((await feed(store)).card?.id !== productId) return json({ error: 'this product is not on the show any more' }, 409);
    const result = await order(store, productId, identityOf(session));
    if (result === 'not_found') return json({ error: 'no such product' }, 404);
    if (result === 'sold_out') return json({ error: 'sold out' }, 409);
    return json(result);
  },

  // POST /api/end: the host ends the show. Closing the room disconnects every
  // viewer; their apps read `ended` and show the products of the show.
  'POST /api/end': async (request, session, store) => {
    if (session.role !== 'host') return json({ error: 'only the host ends the show' }, 403);
    await endShow(store);
    try {
      await rest().rooms.close(roomName());
    } catch (err) {
      if (!notFound(err)) throw err; // already empty
    }
    return json({ ended: true });
  },
};

export async function handle(request) {
  try {
    const url = new URL(request.url);
    if (url.pathname === '/api/join') return request.method === 'POST' ? await join(request, kv()) : json({ error: 'use POST' }, 405);
    const route = routes[`${request.method} ${url.pathname}`];
    if (!route) return json({ error: 'not found' }, 404);
    const session = readSession(bearer(request));
    if (!session) return json({ error: 'join first' }, 401);
    return await route(request, session, kv());
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}
