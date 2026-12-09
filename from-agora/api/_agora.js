// Agora's names, turned into purpleUMe's. Vercel does not turn files whose
// name starts with "_" into functions.
import { randomInt } from 'node:crypto';

/**
 * A purpleUMe room name for an Agora channel name. Channel names may hold
 * spaces and punctuation; room names are 1 to 128 of A-Z a-z 0-9 _ . : -.
 * Other characters (and "_" itself) become "_" and two hex digits per UTF-8
 * byte, so two different channels never share a room and the mapping can be
 * read back.
 */
export function roomForChannel(channel) {
  if (typeof channel !== 'string' || channel.length === 0 || Buffer.byteLength(channel) > 64) {
    throw new Error('channel: 1 to 64 bytes, as on Agora');
  }
  let room = '';
  for (const ch of channel) {
    room += /[A-Za-z0-9.:-]/.test(ch) ? ch : [...Buffer.from(ch)].map((b) => `_${b.toString(16).padStart(2, '0')}`).join('');
  }
  if (room.length > 128) throw new Error('channel: too many special characters for a room name');
  return room;
}

/** The channel name back from a room name made by roomForChannel. */
export function channelForRoom(room) {
  const bytes = [];
  for (let i = 0; i < room.length; i++) {
    if (room[i] === '_') {
      bytes.push(parseInt(room.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(room.charCodeAt(i));
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Agora uids are 32-bit unsigned numbers (0 meant "let Agora choose").
 * purpleUMe identities are strings: keep the number inside, so logs and your
 * database still line up.
 */
export function identityForUid(uid) {
  const n = uid === undefined || uid === 0 ? randomInt(1, 2 ** 32 - 1) : uid;
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32 - 1) throw new Error('uid: 1 to 4294967295');
  return `uid-${n}`;
}

/**
 * Agora's client roles as grants. A host (RtcRole.PUBLISHER, client role
 * "host") publishes camera and microphone; the audience (RtcRole.SUBSCRIBER,
 * client role "audience") only receives. The role is fixed in the token: a
 * role change is a new token.
 */
export const ROLE_GRANTS = {
  host: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  audience: { publish: false, subscribe: true, message: false },
};
