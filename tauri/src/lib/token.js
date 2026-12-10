// Asking your token server for a connection token, with fetch from the page.
// Kept apart from Tauri and the SDK so the tests can run it in Node.

/**
 * POST <server>/api/token with the passcode as a Bearer token.
 * @returns {Promise<{ token: string, identity: string }>}
 */
export async function requestToken({ serverUrl, passcode, room, name, identity }, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`${serverUrl}/api/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${passcode}` },
      body: JSON.stringify({ room, name, ...(identity ? { identity } : {}) }),
    });
  } catch (err) {
    throw new Error(`The token server at ${serverUrl} did not answer (${err?.message ?? err})`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The token server answered ${res.status}`);
  if (typeof data.token !== 'string' || typeof data.identity !== 'string') throw new Error('The token server sent no token');
  return { token: data.token, identity: data.identity };
}
