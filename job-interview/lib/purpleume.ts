// What this app asks of purpleUMe: tokens, signed locally, and the REST API to
// remove a participant. Server-side only.
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import type { Interview } from './interviews';
import { apiSecret } from './secret';
import type { Interviewer } from './session';

let tokens: AccessToken | undefined;
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

export type Rest = Pick<PurpleumeClient, 'participants'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

/** The candidate of an interview: one identity, so a second tab replaces the first. */
export const candidateIdentity = (interview: Pick<Interview, 'id'>) => `candidate-${interview.id}`;

// Written out: a token without grants allows everything. The candidate talks
// and is seen but sends no messages; panel chat is for interviewers.
export const CANDIDATE_GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false } as const;
export const INTERVIEWER_GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true } as const;

/** A token for the interview's room, for its candidate or a signed-in interviewer. */
export function tokenFor(interview: Interview, who: { candidate: true } | { interviewer: Interviewer }): string {
  const isCandidate = 'candidate' in who;
  return accessToken().mint({
    room: interview.room,
    identity: isCandidate ? candidateIdentity(interview) : who.interviewer.id,
    name: isCandidate ? interview.candidateName : who.interviewer.name,
    metadata: JSON.stringify({ role: isCandidate ? 'candidate' : 'interviewer' }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: isCandidate ? { ...CANDIDATE_GRANTS, sources: [...CANDIDATE_GRANTS.sources] } : { ...INTERVIEWER_GRANTS, sources: [...INTERVIEWER_GRANTS.sources] },
  });
}
