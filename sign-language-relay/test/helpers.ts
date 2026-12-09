// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

/** A request with a JSON body and the given cookies ("name=value" each). */
export function request(path: string, cookies: string[] = [], body?: unknown, method = body === undefined ? 'GET' : 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookies.length) headers.cookie = ['other=1', ...cookies].join('; ');
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** The "name=value" part of a response's Set-Cookie header. */
export function cookieOf(res: Response): string {
  const header = res.headers.get('set-cookie');
  if (!header) throw new Error('no Set-Cookie header');
  return header.split(';')[0];
}

export const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
