// Connection tokens, signed locally with the API key secret. Server-side only.
import { AccessToken } from '@purpleume/server';

import { roomOf } from './lessons';
import { HANDS_IDENTITY } from './music';
import { apiSecret } from './secret';

let tokens: AccessToken | undefined;
function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

export type Role = 'teacher' | 'student' | 'hands';

// Written out: a token without grants allows everything. The phone publishes
// its camera and nothing else: no microphone (no echo, no second voice), and
// it receives nothing, which saves its battery and data.
export const GRANTS = {
  teacher: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  student: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  hands: { publish: true, subscribe: false, sources: ['camera'], message: false },
} as const;

const IDENTITY: Record<Role, string> = { teacher: 'teacher', student: 'student', hands: HANDS_IDENTITY };
const NAME: Record<Role, string> = { teacher: 'Teacher', student: 'Student', hands: "Teacher's hands" };

export function lessonToken(id: string, role: Role): string {
  return accessToken().mint({
    room: roomOf(id),
    identity: IDENTITY[role],
    name: NAME[role],
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: { ...GRANTS[role], sources: [...GRANTS[role].sources] },
    // The room's top quality: 720p is the most the free plan allows. On a
    // paid plan, 1080p shows sheet music and fingering in more detail.
    maxResolution: '720p',
  });
}
