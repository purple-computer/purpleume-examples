// Your LiveKit token code built a VideoGrant and put it into an AccessToken.
// Keep the code that decides the grant (who may publish what, in which room)
// and translate its result here, so the rules of who may do what stay where
// they were. Vercel does not turn files whose name starts with "_" into
// functions.

// LiveKit's names for the sources -> purpleUMe's.
const SOURCES = { camera: 'camera', microphone: 'microphone', screen_share: 'screen' };
// The same sources as the numbers of LiveKit's TrackSource enum, for grants
// built with TrackSource.CAMERA and so on rather than with strings.
const SOURCE_ENUM = { 1: 'camera', 2: 'microphone', 3: 'screen_share', 4: 'screen_share_audio' };

// Grant fields that LiveKit puts in a participant's token but that purpleUMe
// keeps on the server side: your server calls the REST API with the API key
// instead (close a room, remove or mute a participant, list rooms).
const SERVER_SIDE = ['roomAdmin', 'roomCreate', 'roomList', 'roomRecord', 'ingressAdmin'];

/**
 * Translates a LiveKit VideoGrant (the object passed to `addGrant`) into the
 * room and the grants of a purpleUMe token.
 *
 * Returns `{ room, grants, dropped }`. `dropped` names what has no place in a
 * purpleUMe token, so that you can see in the logs what to rebuild elsewhere.
 */
export function fromVideoGrant(videoGrant) {
  const g = videoGrant ?? {};
  if (g.roomJoin !== true || typeof g.room !== 'string' || g.room === '') {
    throw new Error('the grant must have roomJoin: true and a room: a purpleUMe token is always for one room');
  }
  const dropped = [];
  const grants = {
    // LiveKit allows publishing, subscribing and data unless the grant says
    // false. A purpleUMe token also allows what it leaves out; writing every
    // field out keeps the token readable.
    publish: g.canPublish !== false,
    subscribe: g.canSubscribe !== false,
    message: g.canPublishData !== false,
  };
  if (Array.isArray(g.canPublishSources)) {
    const sources = [];
    for (const s of g.canPublishSources) {
      const lk = typeof s === 'number' ? SOURCE_ENUM[s] : String(s).toLowerCase();
      const name = SOURCES[lk];
      if (name) sources.push(name);
      else dropped.push(`canPublishSources: ${lk ?? s}`); // screen_share_audio: screen share audio is not sent
    }
    grants.sources = [...new Set(sources)];
  }
  for (const f of SERVER_SIDE) if (g[f]) dropped.push(f);
  if (g.hidden) dropped.push('hidden'); // every participant is listed in the room
  if (g.canUpdateOwnMetadata) dropped.push('canUpdateOwnMetadata'); // name and metadata are fixed in the token
  return { room: g.room, grants, dropped };
}

/** LiveKit's ttl is seconds or a string such as "10m"; purpleUMe's is seconds (60 to 86400). */
export function ttlSeconds(ttl) {
  if (typeof ttl === 'number') return ttl;
  const m = /^(\d+)\s*(s|m|h|d)?$/.exec(String(ttl ?? '').trim());
  if (!m) throw new Error(`ttl: ${ttl}`);
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] ?? 's'];
}
