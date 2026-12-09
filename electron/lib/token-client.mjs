// The main process asks your token server for a token. The renderer never
// sees the server's address or holds anything but the token itself.

/**
 * POST <server>/api/token with the passcode as a Bearer token.
 * @returns {Promise<{ token: string, identity: string }>}
 */
export async function fetchToken(serverUrl, passcode, { room, name }, identity, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/token', serverUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${passcode}` },
    body: JSON.stringify({ room, name, ...(identity ? { identity } : {}) }),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `the token server answered ${res.status}`);
  if (typeof answer.token !== 'string' || typeof answer.identity !== 'string') throw new Error('the token server sent no token');
  return answer;
}
