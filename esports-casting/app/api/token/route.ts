import { currentMatch, visitorOf, type Visitor } from '@/lib/event';
import { handle, json } from '@/lib/http';
import { accessToken } from '@/lib/purpleume';
import { cookieHeader } from '@/lib/session';

// POST /api/token: a token for the match on air. Casters publish, the
// producer and viewers watch. A viewer without a cookie gets a random id.
export async function POST(request: Request) {
  return handle(async () => {
    const match = await currentMatch();
    if (!match) return json({ error: 'no match is on air yet' }, 409);
    let visitor = visitorOf(request);
    const headers: Record<string, string> = {};
    if (!visitor) {
      visitor = { role: 'viewer', id: crypto.randomUUID() } satisfies Visitor;
      headers['set-cookie'] = cookieHeader(visitor);
    }
    // purpleume:excerpt start
    const caster = visitor.role === 'crew' && visitor.as !== 'producer' ? visitor.as : null;
    const identity = visitor.role === 'crew' ? visitor.as : `viewer-${visitor.id}`;
    const token = accessToken().mint({
      room: match.room,
      // The identity is what the pages sort tracks by: feed, caster-1, caster-2.
      identity,
      name: caster ? (caster === 'caster-1' ? 'Caster 1' : 'Caster 2') : visitor.role === 'crew' ? 'Producer' : 'Viewer',
      ttl: 600,
      // Casters publish their camera and microphone; everyone else only
      // watches. Cues from the producer come from the server through the
      // REST API, so nobody needs the message grant to receive them.
      grants: caster
        ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false }
        : { publish: false, subscribe: true, sources: [], message: false },
    });
    // purpleume:excerpt end
    return json({ token, identity, match: match.name }, 200, headers);
  });
}
