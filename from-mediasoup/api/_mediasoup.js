// mediasoup has no permission model of its own: your signaling server decided,
// when a peer joined, which room (router) it went to, whether it could
// produce and which kinds, whether it consumed the others, and whether it
// opened data channels. It then refused `produce`, `consume` and
// `produceData` requests that went beyond that. Keep the code that decides
// it and translate its result here, so the rules of who may do what stay
// where they were. Vercel does not turn files whose name starts with "_"
// into functions.

// Room names: 1 to 128 characters of A-Z a-z 0-9 _ . : -
const ROOM_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

// The `appData.source` your client put on each producer, and the purpleUMe
// source it becomes. Rename the keys if your app used other words.
export const SOURCES = { mic: 'microphone', webcam: 'camera', screen: 'screen' };

/**
 * Translates what your signaling server allowed a peer into the room and the
 * grants of a purpleUMe token.
 *
 *   roomId       the room (one router, or one per worker if you piped them)
 *   produce      the producer sources the peer may create: 'mic', 'webcam', 'screen'
 *   consume      the peer receives the others (it created a receive transport)
 *   dataChannel  the peer may produce and consume data (SCTP was enabled)
 *   forceTcp, preferredCodec  transport and codec choices of your server
 *
 * Returns `{ room, grants, dropped }`. `dropped` names what a purpleUMe token
 * cannot say, so that you can see in the logs what changes.
 */
export function fromMediasoupPeer({ roomId, produce = [], consume = true, dataChannel = true, forceTcp, preferredCodec } = {}) {
  if (typeof roomId !== 'string' || !ROOM_RE.test(roomId)) {
    throw new Error('roomId: 1 to 128 characters of A-Z a-z 0-9 _ . : - (it becomes the room name)');
  }
  if (!Array.isArray(produce)) throw new Error('produce: a list of mic, webcam, screen');
  const sources = [];
  for (const s of produce) {
    if (!Object.hasOwn(SOURCES, s)) throw new Error(`produce: ${s} is not one of ${Object.keys(SOURCES).join(', ')}`);
    if (!sources.includes(SOURCES[s])) sources.push(SOURCES[s]);
  }
  const dropped = [];
  // TCP and TURN fallback happen by themselves; the codec is negotiated.
  if (forceTcp) dropped.push('forceTcp');
  if (preferredCodec) dropped.push(`preferredCodec: ${preferredCodec}`);
  return {
    room: roomId,
    grants: {
      publish: sources.length > 0,
      subscribe: consume === true,
      sources,
      // Data producers went over the same transport; here a message grant.
      // A peer without it still receives messages, it cannot send.
      message: dataChannel === true,
    },
    dropped,
  };
}
