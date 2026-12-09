// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TEAM_PASSCODE = 'blue team 2026 room';
process.env.CHAT_ROOM = 'team-test';
process.env.OPENAI_CHAT_MODEL = 'stand-in-model';
process.env.OPENAI_API_KEY = 'sk-test';

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { MemoryCounter, setCounter } from '../lib/limits';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';
import type { Session } from '../lib/team';

export function freshLimits(): void {
  setCounter(new MemoryCounter());
}

export const ana: Session = { id: 'a1', name: 'Ana' };

/** A request with the session cookie of `who` (or none). */
export function request(path: string, who: Session | null, body?: unknown): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (who) headers.cookie = `other=1; ${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Records the messages the routes send through the REST API. */
export function fakeRest(): { sent: { room: string; topic?: string; payload: string }[] } {
  const sent: { room: string; topic?: string; payload: string }[] = [];
  setRest({
    rooms: {
      sendMessage: async (room: string, m: { topic?: string; payload: string }) => {
        sent.push({ room, ...m });
      },
    },
  } as unknown as Rest);
  return { sent };
}

/**
 * A stand-in for an OpenAI-style server: POST /chat/completions streams
 * `words` as server-sent events, or answers `status` with an error.
 */
export async function fakeModelServer(words: string[], status = 200): Promise<{ url: string; requests: any[]; close: () => Promise<void> }> {
  const requests: any[] = [];
  const server: Server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body || '{}') });
    if (status !== 200 || req.url !== '/v1/chat/completions') {
      res.writeHead(status === 200 ? 404 : status, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'refused by the stand-in', type: 'invalid_request_error' } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'stand-in-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    res.write(chunk({ role: 'assistant', content: '' }, null));
    for (const w of words) res.write(chunk({ content: w }, null));
    res.write(chunk({}, 'stop'));
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/v1`, requests, close: () => new Promise((r) => server.close(() => r())) };
}
