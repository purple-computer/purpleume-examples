// The routes of the audio rooms server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Anyone:   GET /api/talks (the live talks), POST /api/talks/<id>/listen
// Host:     POST /api/host/sign-in, POST /api/talks (a new talk id),
//           GET /api/talks/<id>/hands, POST /api/talks/<id>/invite|audience|mute|remove
// Everyone in a talk: POST /api/talks/<id>/token
// Listener: POST /api/talks/<id>/hand, GET /api/talks/<id>/me
import { randomBytes } from 'node:crypto';

import { isValidIdentity } from '@purpleume/server';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { kv } from './kv.js';
import { audienceOf, liveTalks, removeParticipant, setMicrophoneMuted, talkToken } from './purpleume.js';
import { seal, unseal } from './session.js';
import { HOST } from './stage.js';
import { cleanTopic, INVITE_SECONDS, invite, isInvite, newTalkId, roomOf } from './talks.js';

type Host = { role: 'host' };
type Listener = { role: 'listener'; talk: string; identity: string; name: string };

/** Hands, invitations and "back to the audience" are kept this long. */
const HAND_SECONDS = 12 * 3600;
const handKey = (room: string, identity: string) => `hand:${room}:${identity}`;
const inviteKey = (room: string, identity: string) => `invite:${room}:${identity}`;
const audienceKey = (room: string, identity: string) => `audience:${room}:${identity}`;

const isHost = (request: Request) => unseal<Host>(bearer(request))?.role === 'host';

export async function app(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  const method = request.method;

  return handle(async () => {
    // The host's sign-in. The passcode stands in for your sign-in.
    if (method === 'POST' && pathname === '/api/host/sign-in') {
      if (!passcodeMatches('HOST_PASSCODE', (await body(request)).passcode)) return json({ error: 'wrong passcode' }, 403);
      const host: Host = { role: 'host' };
      return json({ session: seal(host) });
    }

    if (pathname === '/api/talks') {
      if (method === 'GET') return json({ talks: await liveTalks() });
      if (method === 'POST') {
        if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
        return json({ id: newTalkId() });
      }
    }

    const m = pathname.match(/^\/api\/talks\/([^/]+)\/([a-z]+)$/);
    if (!m) return json({ error: 'not found' }, 404);
    const [, id, action] = m;
    const room = roomOf(id);
    if (!room) return json({ error: 'no such talk' }, 404);
    const data = method === 'POST' ? await body(request) : {};

    // POST /api/talks/<id>/listen { name }: the server makes the listener's
    // identity and seals it, with the talk, into the session the app keeps.
    if (method === 'POST' && action === 'listen') {
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const listener: Listener = { role: 'listener', talk: id, identity: `l-${randomBytes(5).toString('hex')}`, name };
      return json({ session: seal(listener), identity: listener.identity });
    }

    // POST /api/talks/<id>/token { invite?, topic? }: the host's token, a
    // speaker's (with an invitation of the host for this listener) or a
    // listener's. Asked again on every reconnect, so an expired invitation
    // means the listener comes back as a listener.
    if (method === 'POST' && action === 'token') {
      if (isHost(request)) return json({ token: talkToken(room, 'host', { identity: HOST, name: 'Host' }, cleanTopic(data.topic)), role: 'host' });
      const listener = unseal<Listener>(bearer(request));
      if (listener?.role !== 'listener' || listener.talk !== id) return json({ error: 'enter a name first' }, 401);
      const role = isInvite(room, listener.identity, data.invite) ? 'speaker' : 'listener';
      if (role === 'speaker') await kv().del(inviteKey(room, listener.identity));
      else await kv().del(audienceKey(room, listener.identity));
      // A new connection starts with the hand down.
      await kv().del(handKey(room, listener.identity));
      return json({ token: talkToken(room, role, listener), role });
    }

    // The listener's side: raise or lower the hand, and ask whether the host
    // has invited them to the stage or sent them back to the audience.
    if (action === 'hand' || action === 'me') {
      const listener = unseal<Listener>(bearer(request));
      if (listener?.role !== 'listener' || listener.talk !== id) return json({ error: 'enter a name first' }, 401);
      if (method === 'POST' && action === 'hand') {
        if (data.up === true) await kv().set(handKey(room, listener.identity), { name: listener.name, at: Date.now() }, HAND_SECONDS);
        else await kv().del(handKey(room, listener.identity));
        return json({ up: data.up === true });
      }
      if (method === 'GET' && action === 'me') {
        const [inv, back, hand] = await Promise.all([
          kv().get<string>(inviteKey(room, listener.identity)),
          kv().get<boolean>(audienceKey(room, listener.identity)),
          kv().get(handKey(room, listener.identity)),
        ]);
        return json({ invite: inv ?? null, audience: back === true, hand: hand !== null });
      }
      return json({ error: 'not found' }, 404);
    }

    // The host's console from here on.
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);

    // GET /api/talks/<id>/hands: the raised hands of the people in the
    // audience now, oldest first. Someone who left takes their hand along.
    if (method === 'GET' && action === 'hands') {
      const audience = await audienceOf(room);
      const hands = await Promise.all(audience.map(async (p) => ({ ...p, at: (await kv().get<{ at: number }>(handKey(room, p.identity)))?.at })));
      return json({ hands: hands.filter((h) => h.at !== undefined).sort((a, b) => a.at! - b.at!) });
    }

    if (method !== 'POST') return json({ error: 'not found' }, 404);
    const identity = typeof data.identity === 'string' ? data.identity : '';
    if (!isValidIdentity(identity) || identity === HOST) return json({ error: 'not this participant' }, 400);

    switch (action) {
      case 'invite':
        // Lifts the server's mute, if any, and keeps a signed invitation for
        // this listener only. The listener's app sees it within a few seconds
        // and joins again with it, as a speaker.
        await setMicrophoneMuted(room, identity, false);
        await kv().del(handKey(room, identity));
        await kv().del(audienceKey(room, identity));
        await kv().set(inviteKey(room, identity), invite(room, identity), INVITE_SECONDS);
        return json({ ok: true });
      case 'audience':
        // The server mutes the speaker's microphone first, so a modified app
        // cannot keep talking, then the app joins again as a listener.
        await setMicrophoneMuted(room, identity, true);
        await kv().del(inviteKey(room, identity));
        await kv().set(audienceKey(room, identity), true, INVITE_SECONDS);
        return json({ ok: true });
      case 'mute':
        await setMicrophoneMuted(room, identity, data.muted === true);
        return json({ ok: true });
      case 'remove':
        // With ban, the listener cannot join again while their tokens are valid.
        await removeParticipant(room, identity, data.ban === true);
        return json({ ok: true });
      default:
        return json({ error: 'not found' }, 404);
    }
  });
}
