// The two purpleUMe REST calls this example makes, with fetch: Workers have
// no purpleUMe server SDK. The API key secret goes in the Authorization header.

const API_BASE = 'https://api.purpleume.com';
/** Seconds a token may be used to join; people already in the call stay connected. */
export const TOKEN_TTL = 600;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`purpleUMe answered ${status}: ${code}`);
  }
}

async function call(secret: string, method: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${secret}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
    throw new ApiError(res.status, err.error?.code ?? 'unknown');
  }
  return res;
}

/** POST /v1/tokens: a token for one person in one room. */
export async function mintToken(secret: string, room: string, identity: string): Promise<string> {
  const res = await call(secret, 'POST', '/v1/tokens', {
    room,
    identity,
    ttl: TOKEN_TTL,
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Strangers on camera: moderation on, whatever the project's default.
    moderation: true,
  });
  return ((await res.json()) as { token: string }).token;
}

/** Disconnects someone and keeps them out of the room until their tokens expire. */
export async function removeWithBan(secret: string, room: string, identity: string): Promise<void> {
  try {
    await call(secret, 'DELETE', `/v1/rooms/${encodeURIComponent(room)}/participants/${encodeURIComponent(identity)}?ban=true`);
  } catch (err) {
    // not_found: they had left already.
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
}
