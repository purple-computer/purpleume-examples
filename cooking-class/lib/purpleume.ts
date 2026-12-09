// Connection tokens, signed locally with the API key secret. Server-side only.
import { AccessToken } from '@purpleume/server';

import { roomOf } from './classes';
import { COUNTER, INSTRUCTOR } from './kitchen';
import { apiSecret } from './secret';

let tokens: AccessToken | undefined;
function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

export type Role = 'instructor' | 'counter' | 'student';

// purpleume:excerpt start
// Three kinds of token for one room, grants written out (a token without
// grants allows everything). The laptop sends the face and the voice and
// sends recipe steps. The counter device sends its camera and nothing else:
// no second microphone, and it receives nothing, which saves its battery.
// Students watch, and send raised hands and questions as messages.
export const GRANTS = {
  instructor: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
  counter: { publish: true, subscribe: false, sources: ['camera'], message: false },
  student: { publish: false, subscribe: true, message: true },
} as const;

export function classToken(classId: string, role: Role, student?: { identity: string; name: string }): string {
  const who =
    role === 'student' && student
      ? student
      : role === 'counter'
        ? { identity: COUNTER, name: 'Counter view' }
        : { identity: INSTRUCTOR, name: 'Instructor' };
  const grants = GRANTS[role];
  return accessToken().mint({
    room: roomOf(classId),
    identity: who.identity,
    name: who.name,
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: 'sources' in grants ? { ...grants, sources: [...grants.sources] } : { ...grants },
    // 720p is the most the Free plan allows; every token of the room says the same.
    maxResolution: '720p',
  });
}
// purpleume:excerpt end
