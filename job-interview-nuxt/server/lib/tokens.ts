// What the token route decides, with no Nuxt or h3 in it, so the tests can
// call it directly. server/api/interviews/[id]/token.post.ts is the route
// around it.
import type { AccessToken } from '@purpleume/server';

import { isCandidateKey, type Interview } from './interviews';
import type { Interviewer } from './session';

/** The candidate of an interview: one identity, so a second tab replaces the first. */
export const candidateIdentity = (interview: Pick<Interview, 'id'>) => `candidate-${interview.id}`;

// Seconds a token is valid for joining. People already in the room stay;
// the SDK asks for a new token through getToken when it reconnects.
export const TTL = 600;

export type Answer = { status: number; body: Record<string, unknown> };

/**
 * A token for the interview's room: for a signed-in interviewer, or for the
 * candidate with the key of their link.
 */
export function interviewToken(tokens: AccessToken, secret: string, interview: Interview | null, interviewer: Interviewer | null, key: unknown): Answer {
  // purpleume:excerpt start
  if (!interview) return { status: 404, body: { error: 'no such interview' } };
  if (interview.finishedAt) return { status: 410, body: { error: 'this interview has ended' } };

  if (interviewer) {
    // Panel members: camera, microphone and panel chat. The identity comes
    // from the signed session cookie, the room from the interview record.
    const token = tokens.mint({
      room: interview.room,
      identity: interviewer.id,
      name: interviewer.name,
      metadata: JSON.stringify({ role: 'interviewer' }),
      ttl: TTL,
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    });
    return { status: 200, body: { token, identity: interviewer.id, role: 'interviewer' } };
  }
  if (isCandidateKey(secret, interview, key)) {
    // The candidate: camera and microphone, no messages. Panel chat is sent
    // with `to` the other interviewers, so it never reaches this identity.
    const token = tokens.mint({
      room: interview.room,
      identity: candidateIdentity(interview),
      name: interview.candidateName,
      metadata: JSON.stringify({ role: 'candidate' }),
      ttl: TTL,
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return { status: 200, body: { token, identity: candidateIdentity(interview), role: 'candidate', consentAt: interview.consentAt } };
  }
  return { status: 403, body: { error: 'sign in, or open the link you were sent' } };
  // purpleume:excerpt end
}
