import { beforeEach, describe, expect, test } from 'vitest';

import { decodeToken, PurpleumeClient, signWebhook } from '@purpleume/server';

// Made-up secrets of the right shape: tokens are signed locally, and the REST
// client below answers by itself, so nothing is sent.
const API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const WEBHOOK_SECRET = `whsec_${'b'.repeat(43)}`;
process.env.PURPLEUME_API_SECRET = API_SECRET;
process.env.PURPLEUME_WEBHOOK_SECRET = WEBHOOK_SECRET;

const { COOKIE, identityOf, setPurpleume, setStore } = await import('../api/_lib.js');
const { MemoryStore } = await import('../api/_store.js');
const { POST: match } = await import('../api/match.js');
const { POST: token } = await import('../api/token.js');
const { POST: leave } = await import('../api/leave.js');
const { POST: report } = await import('../api/report.js');
const { POST: webhook } = await import('../api/webhooks/purpleume.js');

let requests: string[] = [];
let answer = { status: 204, body: '' };
beforeEach(() => {
  requests = [];
  answer = { status: 204, body: '' };
  setStore(new MemoryStore());
  setPurpleume(
    new PurpleumeClient({
      apiSecret: API_SECRET,
      maxRetries: 0,
      fetch: async (input, init) => {
        requests.push(`${init?.method ?? 'GET'} ${String(input)}`);
        return new Response(answer.status === 204 ? null : answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } });
      },
    }),
  );
});

const A = `u-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`;
const B = `u-${'2'.repeat(8)}-2222-2222-2222-${'2'.repeat(12)}`;
function post(path: string, cookie?: string, ip?: string): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = `${COOKIE}=${cookie}`;
  if (ip) headers['x-forwarded-for'] = ip;
  return new Request(`http://localhost${path}`, { method: 'POST', headers });
}
type Body = { status?: string; token?: string; error?: string };

describe('match and token', () => {
  test('a new visitor gets an HTTP-only cookie, and the identity is an HMAC of it, not the value', async () => {
    const res = await match(post('/api/match'));
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(new RegExp(`^${COOKIE}=u-[0-9a-f-]{36}; Path=/api; HttpOnly`));
    expect(identityOf(A)).toMatch(/^v-[0-9a-f]{32}$/);
    expect(identityOf(A)).not.toContain(A);
  });

  test('two visitors are paired, each gets a token for the same new room with message and moderation', async () => {
    expect(((await (await match(post('/api/match', A))).json()) as Body).status).toBe('waiting');
    const b = (await (await match(post('/api/match', B))).json()) as Body;
    const a = (await (await match(post('/api/match', A))).json()) as Body;
    expect(a.status).toBe('matched');
    const ca = decodeToken(a.token!).claims;
    const cb = decodeToken(b.token!).claims;
    expect(ca.room).toMatch(/^random-[0-9a-f-]{36}$/);
    expect(cb.room).toBe(ca.room);
    expect(ca.sub).toBe(identityOf(A));
    expect(cb.sub).toBe(identityOf(B));
    expect(ca.grants).toEqual({ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });
    expect(ca.moderation).toBe(true);
    expect(ca.exp - ca.iat).toBe(600);

    // getToken on reconnect: the same room, for the matched visitor only.
    const again = (await (await token(post('/api/token', A))).json()) as Body;
    expect(decodeToken(again.token!).claims.room).toBe(ca.room);
    expect((await token(post('/api/token'))).status).toBe(404);
    expect((await token(post('/api/token', `u-${'3'.repeat(8)}-3333-3333-3333-${'3'.repeat(12)}`))).status).toBe(404);
  });

  test('leave takes the visitor out of the queue', async () => {
    await match(post('/api/match', A));
    expect((await leave(post('/api/leave', A))).status).toBe(204);
    expect(((await (await match(post('/api/match', B))).json()) as Body).status).toBe('waiting');
  });

  test('match is limited per visitor', async () => {
    let last = 0;
    for (let i = 0; i < 91; i++) last = (await match(post('/api/match', A))).status;
    expect(last).toBe(429);
  });
});

describe('report', () => {
  test('removes the partner with a ban and keeps them and their IP address out of matching', async () => {
    await match(post('/api/match', A, '198.51.100.1'));
    await match(post('/api/match', B, '198.51.100.2'));
    const room = decodeToken(((await (await token(post('/api/token', A))).json()) as Body).token!).claims.room;
    expect((await report(post('/api/report', A, '198.51.100.1'))).status).toBe(204);
    expect(requests).toEqual([`DELETE https://api.purpleume.com/v1/rooms/${room}/participants/${identityOf(B)}?ban=true`]);
    expect((await match(post('/api/match', B, '198.51.100.2'))).status).toBe(403);
    expect((await match(post('/api/match', `u-${'4'.repeat(8)}-4444-4444-4444-${'4'.repeat(12)}`, '198.51.100.2'))).status).toBe(403);
  });

  test('without a match there is nobody to report; someone who already left is still banned', async () => {
    expect((await report(post('/api/report', A))).status).toBe(404);
    expect((await report(post('/api/report'))).status).toBe(404);
    await match(post('/api/match', A));
    await match(post('/api/match', B));
    answer = { status: 404, body: JSON.stringify({ error: { code: 'not_found', message: 'no such participant' } }) };
    expect((await report(post('/api/report', A))).status).toBe(204);
    expect((await match(post('/api/match', B))).status).toBe(403);
  });
});

describe('webhook', () => {
  function delivery(type: string, data: Record<string, unknown>, secret = WEBHOOK_SECRET, id = `evt_${Math.random()}`): Request {
    const body = JSON.stringify({ id, type, created: Math.floor(Date.now() / 1000), data });
    return new Request('http://localhost/api/webhooks/purpleume', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'purpleume-signature': signWebhook(body, secret, new Date()), 'purpleume-event-id': id },
      body,
    });
  }
  const flagged = { room: { name: 'random-1' }, participant: { identity: 'v-flagged' }, category: 'sexual', action: 'block' };

  test('a signed moderation.flagged removes and bans the flagged person, once per event id', async () => {
    expect((await webhook(delivery('moderation.flagged', flagged, WEBHOOK_SECRET, 'evt_same'))).status).toBe(204);
    expect(requests).toEqual(['DELETE https://api.purpleume.com/v1/rooms/random-1/participants/v-flagged?ban=true']);
    expect((await webhook(delivery('moderation.flagged', flagged, WEBHOOK_SECRET, 'evt_same'))).status).toBe(204);
    expect(requests).toHaveLength(1);
  });

  test('a wrong signature or a changed body is refused, and other events are accepted and ignored', async () => {
    expect((await webhook(delivery('moderation.flagged', flagged, `whsec_${'c'.repeat(43)}`))).status).toBe(400);
    const good = delivery('moderation.flagged', flagged);
    const changed = new Request(good.url, { method: 'POST', headers: good.headers, body: (await good.text()).replace('v-flagged', 'v-someone') });
    expect((await webhook(changed)).status).toBe(400);
    expect((await webhook(delivery('participant.joined', { room: { name: 'random-1' } }))).status).toBe(204);
    expect(requests).toEqual([]);
  });

  test('without PURPLEUME_WEBHOOK_SECRET it answers 500', async () => {
    delete process.env.PURPLEUME_WEBHOOK_SECRET;
    try {
      expect((await webhook(delivery('webhook.test', {}))).status).toBe(500);
    } finally {
      process.env.PURPLEUME_WEBHOOK_SECRET = WEBHOOK_SECRET;
    }
  });
});
