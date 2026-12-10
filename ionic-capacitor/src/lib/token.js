// Asking your token server for a connection token. Kept apart from Capacitor
// and the SDK so the tests can run it in Node.

/** The token server when VITE_TOKEN_SERVER_URL is not set: on your computer. */
export function defaultServerUrl(platform) {
  // The Android emulator reaches the computer it runs on at 10.0.2.2; the
  // iOS Simulator and a browser reach it at localhost.
  return platform === 'android' ? 'http://10.0.2.2:3001' : 'http://localhost:3001';
}

export function tokenServerUrl(configured, platform) {
  const url = (configured ?? '').trim();
  return url ? url.replace(/\/+$/, '') : defaultServerUrl(platform);
}

/**
 * POST <server>/api/token with the passcode as a Bearer token.
 *
 * `post(url, headers, body)` sends the request and answers `{ status, data }`
 * with the parsed JSON: the native HTTP of Capacitor in the app, fetch in a
 * browser.
 * @returns {Promise<{ token: string, identity: string }>}
 */
export async function requestToken({ serverUrl, passcode, room, name, identity }, post) {
  let answer;
  try {
    answer = await post(
      `${serverUrl}/api/token`,
      { 'content-type': 'application/json', authorization: `Bearer ${passcode}` },
      { room, name, ...(identity ? { identity } : {}) },
    );
  } catch (err) {
    throw new Error(`The token server at ${serverUrl} did not answer (${err?.message ?? err})`);
  }
  const data = typeof answer.data === 'string' ? safeJSON(answer.data) : (answer.data ?? {});
  if (answer.status !== 200) throw new Error(data.error ?? `The token server answered ${answer.status}`);
  if (typeof data.token !== 'string' || typeof data.identity !== 'string') throw new Error('The token server sent no token');
  return { token: data.token, identity: data.identity };
}

function safeJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** fetch as a `post` for requestToken, for the browser. */
export async function fetchPost(url, headers, body) {
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
