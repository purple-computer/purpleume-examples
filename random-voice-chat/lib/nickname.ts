// A random nickname and colour for each call. Made from the identity and the
// room, so both people see the same name for the same person, it changes with
// every call, and nothing has to be stored.
import { createHash } from 'node:crypto';

const ADJECTIVES = ['Amber', 'Brave', 'Calm', 'Clever', 'Gentle', 'Happy', 'Jolly', 'Lucky', 'Mellow', 'Quiet', 'Sunny', 'Swift', 'Witty', 'Cosmic', 'Misty', 'Velvet'];
const ANIMALS = ['Otter', 'Falcon', 'Panda', 'Heron', 'Fox', 'Koala', 'Lynx', 'Moose', 'Owl', 'Seal', 'Tiger', 'Whale', 'Badger', 'Crane', 'Gecko', 'Raven'];
const COLOURS = ['#d9480f', '#2b8a3e', '#1971c2', '#9c36b5', '#e67700', '#0c8599', '#c2255c', '#5f3dc4'];

export function nicknameOf(identity: string, room: string): { name: string; colour: string } {
  const h = createHash('sha256').update(`${room}\n${identity}`).digest();
  return { name: `${ADJECTIVES[h[0] % ADJECTIVES.length]} ${ANIMALS[h[1] % ANIMALS.length]}`, colour: COLOURS[h[2] % COLOURS.length] };
}
