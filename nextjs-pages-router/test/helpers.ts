// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ROOM_PASSCODE = 'correct-horse-battery';

import { Readable } from 'node:stream';
import type { NextApiRequest, NextApiResponse } from 'next';

export type Result = { status: number; headers: Record<string, string>; body: unknown };

/** Calls a Pages Router API handler with a stand-in request and response. */
export async function call(
  handler: (req: NextApiRequest, res: NextApiResponse) => unknown,
  init: { method?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {},
): Promise<Result> {
  const req = (init.raw !== undefined ? Readable.from([Buffer.from(init.raw)]) : Readable.from([])) as unknown as NextApiRequest;
  Object.assign(req, { method: init.method ?? 'POST', headers: init.headers ?? {}, body: init.body, query: {} });
  const out: Result = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(k: string, v: string) {
      out.headers[k.toLowerCase()] = v;
      return res;
    },
    status(s: number) {
      out.status = s;
      return res;
    },
    json(b: unknown) {
      out.body = b;
      return res;
    },
    send(b: unknown) {
      out.body = b;
      return res;
    },
    end() {
      return res;
    },
  } as unknown as NextApiResponse;
  await handler(req, res);
  return out;
}

/** The cookie header of a signed-in user. */
export async function signedIn(name = 'Ana'): Promise<string> {
  const { default: login } = await import('../pages/api/login');
  const r = await call(login, { body: { name, passcode: 'correct-horse-battery' } });
  if (r.status !== 204) throw new Error(`login ${r.status}`);
  return r.headers['set-cookie'].split(';')[0];
}
