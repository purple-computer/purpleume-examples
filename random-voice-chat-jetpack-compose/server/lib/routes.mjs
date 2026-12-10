// The server's routes, written against the web's Request and Response so the
// same code runs as Vercel Functions (api/) and as a Node server (server.mjs)
// on your computer, Railway or any container host.
import { ConfigError, clientIp, json } from './http.mjs';
import { notFound, rest } from './purpleume.mjs';
import { BAN_SECONDS } from './store.mjs';
import { limited, mint, store, visitor } from './voice.mjs';

const routes = {
  // POST /api/match: pairs the caller with someone, or keeps them waiting.
  // The app asks about once a second while it waits. When a match is made,
  // the answer carries a voice-only token for the new room.
  'POST /api/match': async (request) => {
    const v = visitor(request, true);
    const device = v.device ? { device: v.device } : {};
    const slow = await limited(request, v.id, 'match', 90, 60);
    if (slow) return slow;
    const result = await store().match(v.id, clientIp(request));
    if (result.status === 'banned') return json({ status: 'banned', ...device }, 403);
    if (result.status === 'waiting') return json({ status: 'waiting', ...device });
    return json({ status: 'matched', ...mint(result.room, v.id), ...device });
  },

  // POST /api/leave: out of the queue and out of the current match, before
  // looking for the next person or stopping.
  'POST /api/leave': async (request) => {
    const v = visitor(request, false);
    if (v) await store().leave(v.id);
    return new Response(null, { status: 204 });
  },

  // POST /api/token: a new token for the room of the caller's current match,
  // when the SDK has to reconnect after the first token's 10 minutes.
  'POST /api/token': async (request) => {
    const v = visitor(request, false);
    if (!v) return json({ error: 'no match' }, 404);
    const slow = await limited(request, v.id, 'token', 30, 60);
    if (slow) return slow;
    const call = await store().call(v.id);
    if (!call) return json({ error: 'no match' }, 404);
    return json({ token: mint(call.room, v.id).token });
  },

  // POST /api/report: the caller reports the stranger they are talking to.
  // The server knows who that is from the match, so the app sends nothing:
  // it cannot report someone it was not paired with.
  'POST /api/report': async (request) => {
    const v = visitor(request, false);
    if (!v) return json({ error: 'no match' }, 404);
    const slow = await limited(request, v.id, 'report', 5, 600);
    if (slow) return slow;
    const call = await store().call(v.id);
    if (!call) return json({ error: 'no match' }, 404);
    // Out of matching for a day, by device and by IP address when it is
    // known. This comes first, so that they stay out even if the request
    // below fails.
    await store().ban(call.peer, call.peerIp, BAN_SECONDS);
    // Out of the room now, and kept out of it until their token expires.
    try {
      await rest().participants.remove(call.room, call.peer, { ban: true });
    } catch (err) {
      if (!notFound(err)) throw err; // they had already left
    }
    // A real service keeps reports in a database and reviews them. Here they
    // go to the log.
    console.log(JSON.stringify({ event: 'report', room: call.room, reporter: v.id, reported: call.peer }));
    return new Response(null, { status: 204 });
  },
};

export async function handle(request) {
  try {
    const route = routes[`${request.method} ${new URL(request.url).pathname}`];
    return route ? await route(request) : json({ error: 'not found' }, 404);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}
