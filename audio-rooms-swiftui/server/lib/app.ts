// The routes of the audio rooms server, written against the web's Request and
// Response: the same code runs as a Vercel Function (api/index.ts) and as a
// Node.js server (server.ts, for Docker and Railway).
//
// Anyone:   GET /api/talks (the live talks), POST /api/talks/<id>/listen
// Host:     POST /api/host/sign-in, POST /api/talks (a new talk id),
//           POST /api/talks/<id>/invite|audience|mute|remove
// Everyone in a talk: POST /api/talks/<id>/token
//
// Raised hands do not come here: the listener's app sends them to the host
// as room messages. The invitation to the stage and "back to the audience"
// go from this server to that one listener as room messages too, so nothing
// is stored and the apps do not ask the server again and again.
import { randomBytes } from 'node:crypto';

import { isValidIdentity } from '@purpleume/server';

import { bearer, body, cleanName, handle, json, passcodeMatches } from './http.js';
import { liveTalks, removeParticipant, sendStage, setMicrophoneMuted, talkToken } from './purpleume.js';
import { seal, unseal } from './session.js';
import { HOST } from './stage.js';
import { cleanTopic, invite, isInvite, newTalkId, roomOf } from './talks.js';

type Host = { role: 'host' };
type Listener = { role: 'listener'; talk: string; identity: string; name: string };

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
    if (!m || method !== 'POST') return json({ error: 'not found' }, 404);
    const [, id, action] = m;
    const room = roomOf(id);
    if (!room) return json({ error: 'no such talk' }, 404);
    const data = await body(request);

    // POST /api/talks/<id>/listen { name }: the server makes the listener's
    // identity and seals it, with the talk, into the session the app keeps.
    if (action === 'listen') {
      const name = cleanName(data.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      const listener: Listener = { role: 'listener', talk: id, identity: `l-${randomBytes(5).toString('hex')}`, name };
      return json({ session: seal(listener), identity: listener.identity });
    }

    // POST /api/talks/<id>/token { invite?, topic? }: the host's token, a
    // speaker's (with an invitation of the host for this listener) or a
    // listener's. Asked again on every reconnect, so an expired invitation
    // means the listener comes back as a listener.
    if (action === 'token') {
      if (isHost(request)) return json({ token: talkToken(room, 'host', { identity: HOST, name: 'Host' }, cleanTopic(data.topic)), role: 'host' });
      const listener = unseal<Listener>(bearer(request));
      if (listener?.role !== 'listener' || listener.talk !== id) return json({ error: 'enter a name first' }, 401);
      const role = isInvite(room, listener.identity, data.invite) ? 'speaker' : 'listener';
      return json({ token: talkToken(room, role, listener), role });
    }

    // The host's console from here on.
    if (!isHost(request)) return json({ error: 'sign in as the host' }, 401);
    const identity = typeof data.identity === 'string' ? data.identity : '';
    if (!isValidIdentity(identity) || identity === HOST) return json({ error: 'not this participant' }, 400);

    switch (action) {
      case 'invite':
        // Lifts the server's mute, if any, and sends a signed invitation to
        // this listener only. Their app joins again with it, as a speaker.
        await setMicrophoneMuted(room, identity, false);
        await sendStage(room, identity, { invite: invite(room, identity) });
        return json({ ok: true });
      case 'audience':
        // The server mutes the speaker's microphone first, so a modified app
        // cannot keep talking, then tells the app to join again as a listener.
        await setMicrophoneMuted(room, identity, true);
        await sendStage(room, identity, { audience: true });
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
