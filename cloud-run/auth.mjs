// The two kinds of caller this service trusts, both checked with Google's
// public keys and no SDK of their own:
//
// - users of your app, with a Firebase Authentication (or Identity Platform)
//   ID token: verifyUser
// - Cloud Scheduler, with a Google-signed OIDC token for its service account:
//   verifyScheduler
import { createRemoteJWKSet, jwtVerify } from 'jose';

// Firebase ID tokens are signed with these keys (Firebase docs, "Verify ID
// tokens using a third-party JWT library").
const FIREBASE_KEYS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
// Google's OIDC keys, for the tokens Cloud Scheduler sends.
const GOOGLE_KEYS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

/** The bearer token of a request, or ''. */
export function bearer(header) {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return m ? m[1] : '';
}

/**
 * Checks a Firebase ID token and returns the user: { uid, name }. Throws when
 * the token is not valid for this Firebase project.
 */
export async function verifyUser(idToken, projectId, keys = FIREBASE_KEYS) {
  if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID');
  const { payload } = await jwtVerify(idToken, keys, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    algorithms: ['RS256'],
  });
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('no sub');
  return { uid: payload.sub, name: typeof payload.name === 'string' ? payload.name : undefined };
}

/**
 * Checks the OIDC token Cloud Scheduler attaches to its request: signed by
 * Google, for this service's URL, and from the scheduler's service account.
 */
export async function verifyScheduler(token, { audience, serviceAccount }, keys = GOOGLE_KEYS) {
  // Without both, any Google-signed token would pass: refuse instead.
  if (!audience || !serviceAccount) throw new Error('Set CATCH_UP_AUDIENCE and SCHEDULER_SERVICE_ACCOUNT');
  const { payload } = await jwtVerify(token, keys, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience,
    algorithms: ['RS256'],
  });
  if (payload.email !== serviceAccount || payload.email_verified !== true) throw new Error('not the scheduler');
}
