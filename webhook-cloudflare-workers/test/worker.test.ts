// The receiver, the queue consumer and the catch-up, inside workerd with a
// local D1 database.
import { createExecutionContext, createMessageBatch, getQueueResult, waitOnExecutionContext } from 'cloudflare:test';
import { env as testEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import worker from '../src/index';
import type { Env } from '../src/index';
import { catchUp } from '../src/pipeline';
import { signWebhook, verifyWebhook } from '../src/verify';
import type { WebhookEvent } from '../src/verify';

const env = testEnv as unknown as Env;
const SECRET = env.PURPLEUME_WEBHOOK_SECRET;
const now = () => Math.floor(Date.now() / 1000);

function event(type: string, data: Record<string, unknown> = {}, extra: Partial<WebhookEvent> = {}): WebhookEvent {
  return { id: `evt_${crypto.randomUUID()}`, type, created: now(), region: 'global', project: 'prj_test', data, ...extra };
}

async function deliver(body: string, signature: string | null): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signature !== null) headers['purpleume-signature'] = signature;
  const request = new Request('http://example.com/webhooks/purpleume', { method: 'POST', headers, body });
  return worker.fetch(request as Request<unknown, IncomingRequestCfProperties>, env);
}

const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

beforeEach(async () => {
  for (const t of ['processed_events', 'moderation_flags', 'moderation_status']) await env.DB.exec(`DELETE FROM ${t}`);
});
afterEach(() => vi.restoreAllMocks());

describe('the signature', () => {
  it('accepts the exact bytes and refuses anything else', async () => {
    const body = JSON.stringify(event('webhook.test', { message: 'hi' }));
    const header = await signWebhook(body, SECRET);
    const raw = new TextEncoder().encode(body).buffer as ArrayBuffer;
    expect((await verifyWebhook(raw, header, SECRET)).type).toBe('webhook.test');
    // One space more: the parsed JSON is the same, the bytes are not.
    const respaced = new TextEncoder().encode(body.replace(':', ': ')).buffer as ArrayBuffer;
    await expect(verifyWebhook(respaced, header, SECRET)).rejects.toThrow('mismatch');
    await expect(verifyWebhook(raw, header, 'whsec_another_secret')).rejects.toThrow('mismatch');
    await expect(verifyWebhook(raw, null, SECRET)).rejects.toThrow('malformed');
    await expect(verifyWebhook(raw, 'v1=abcd', SECRET)).rejects.toThrow('malformed');
  });

  it('refuses a timestamp more than 5 minutes away', async () => {
    const body = JSON.stringify(event('webhook.test'));
    const raw = new TextEncoder().encode(body).buffer as ArrayBuffer;
    const old = await signWebhook(body, SECRET, now() - 301);
    await expect(verifyWebhook(raw, old, SECRET)).rejects.toThrow('timestamp');
    const fine = await signWebhook(body, SECRET, now() - 299);
    await expect(verifyWebhook(raw, fine, SECRET)).resolves.toBeTruthy();
  });

  it('accepts either of two v1 values, as during a secret rotation', async () => {
    const body = JSON.stringify(event('webhook.test'));
    const t = now();
    const withOld = await signWebhook(body, 'whsec_the_old_secret', t);
    const withNew = await signWebhook(body, SECRET, t);
    const header = `${withOld},${withNew.split(',')[1]}`;
    const raw = new TextEncoder().encode(body).buffer as ArrayBuffer;
    await expect(verifyWebhook(raw, header, SECRET)).resolves.toBeTruthy();
  });
});

describe('POST /webhooks/purpleume', () => {
  it('records the id, queues the event and answers 200', async () => {
    const send = vi.spyOn(env.EVENTS, 'send').mockResolvedValue(undefined as never);
    const e = event('moderation.flagged', { room: { name: 'r1' }, participant: { identity: 'u1' }, category: 'nudity' });
    const body = JSON.stringify(e);
    const res = await deliver(body, await signWebhook(body, SECRET));
    expect(res.status).toBe(200);
    expect(send).toHaveBeenCalledWith(e);
    const row = await env.DB.prepare('SELECT type, source FROM processed_events WHERE id = ?').bind(e.id).first();
    expect(row).toEqual({ type: 'moderation.flagged', source: 'webhook' });
  });

  it('answers 200 to a repeated delivery without queueing it again', async () => {
    const send = vi.spyOn(env.EVENTS, 'send').mockResolvedValue(undefined as never);
    const body = JSON.stringify(event('participant.joined'));
    expect((await deliver(body, await signWebhook(body, SECRET))).status).toBe(200);
    const again = await deliver(body, await signWebhook(body, SECRET));
    expect(again.status).toBe(200);
    expect(await again.text()).toBe('duplicate');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses a bad signature with 400 and records nothing', async () => {
    const send = vi.spyOn(env.EVENTS, 'send');
    const body = JSON.stringify(event('participant.joined'));
    expect((await deliver(body, await signWebhook(body, 'whsec_wrong'))).status).toBe(400);
    expect((await deliver(body, null)).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
    expect(await count('processed_events')).toBe(0);
  });

  it('forgets the id when the queue refuses, so the retry is handled', async () => {
    vi.spyOn(env.EVENTS, 'send').mockRejectedValueOnce(new Error('queue down'));
    const body = JSON.stringify(event('participant.left'));
    await expect(deliver(body, await signWebhook(body, SECRET))).rejects.toThrow('queue down');
    expect(await count('processed_events')).toBe(0);
  });

  it('answers /healthz, 404 elsewhere and 405 to a GET', async () => {
    const get = (path: string) => worker.fetch(new Request(`http://example.com${path}`) as Request<unknown, IncomingRequestCfProperties>, env);
    expect((await get('/healthz')).status).toBe(200);
    expect((await get('/nope')).status).toBe(404);
    expect((await get('/webhooks/purpleume')).status).toBe(405);
  });
});

describe('the queue consumer', () => {
  it('stores a flag, and keeps the newest moderation status per region', async () => {
    const flagged = event('moderation.flagged', {
      incidentId: 'inc_1',
      room: { name: 'r1' },
      participant: { identity: 'u1' },
      track: { sid: 'tr_1' },
      category: 'nudity',
      score: 0.97,
      action: 'block',
    });
    const down = event('moderation.unavailable', { failMode: 'closed' }, { created: now() - 60 });
    const up = event('moderation.recovered', { failMode: 'closed' }, { created: now() });
    const unknown = event('something.new', {});
    // The recovery arrives first: the older outage must not overwrite it.
    const batch = createMessageBatch<WebhookEvent>('purpleume-events', [flagged, up, down, unknown].map((body, i) => ({ id: `m${i}`, timestamp: new Date(), attempts: 1, body })));
    const ctx = createExecutionContext();
    await worker.queue(batch, env);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks.sort()).toEqual(['m0', 'm1', 'm2', 'm3']);

    expect(await env.DB.prepare('SELECT room, identity, category, action, score FROM moderation_flags').first()).toEqual({
      room: 'r1',
      identity: 'u1',
      category: 'nudity',
      action: 'block',
      score: 0.97,
    });
    expect(await env.DB.prepare('SELECT region, available FROM moderation_status').first()).toEqual({ region: 'global', available: 1 });
  });

  it('retries a message that fails and acknowledges the others', async () => {
    const good = event('webhook.test');
    const bad = event('moderation.flagged', { room: { name: 'r' }, participant: { identity: 'u' }, category: 'x' });
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('moderation_flags')) throw new Error('D1 is busy');
      return prepare(sql);
    });
    const batch = createMessageBatch<WebhookEvent>('purpleume-events', [
      { id: 'ok', timestamp: new Date(), attempts: 1, body: good },
      { id: 'bad', timestamp: new Date(), attempts: 1, body: bad },
    ]);
    const ctx = createExecutionContext();
    await worker.queue(batch, env);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(['ok']);
    expect(result.retryMessages.map((m) => m.msgId)).toEqual(['bad']);
  });
});

describe('the catch-up', () => {
  it('reads every page of GET /v1/events and queues only the new events', async () => {
    const send = vi.spyOn(env.EVENTS, 'send').mockResolvedValue(undefined as never);
    const seen = event('participant.joined');
    const body = JSON.stringify(seen);
    await deliver(body, await signWebhook(body, SECRET)); // came by webhook already
    const missed = [event('participant.left'), event('room.finished')];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ data: [seen, missed[0]], nextCursor: 'c2' }))
      .mockResolvedValueOnce(Response.json({ data: [missed[1]], nextCursor: null }));

    expect(await catchUp(env)).toEqual({ listed: 3, queued: 2 });
    const first = new URL(String(fetchSpy.mock.calls[0]![0]));
    expect(first.pathname).toBe('/v1/events');
    expect(Date.parse(first.searchParams.get('since')!) / 1000).toBe(seen.created - 24 * 3600);
    expect(new URL(String(fetchSpy.mock.calls[1]![0])).searchParams.get('cursor')).toBe('c2');
    expect((fetchSpy.mock.calls[0]![1]!.headers as Record<string, string>).authorization).toBe(`Bearer ${env.PURPLEUME_API_SECRET}`);
    expect(send).toHaveBeenCalledTimes(3); // the webhook's and the two missed
    const sources = await env.DB.prepare('SELECT source, COUNT(*) AS n FROM processed_events GROUP BY source ORDER BY source').all();
    expect(sources.results).toEqual([{ source: 'catch-up', n: 2 }, { source: 'webhook', n: 1 }]);
  });

  it('does nothing without an API key secret', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await catchUp({ ...env, PURPLEUME_API_SECRET: '' })).toEqual({ listed: 0, queued: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('runs from the cron trigger', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ data: [], nextCursor: null }));
    const ctx = createExecutionContext();
    await worker.scheduled({ cron: '*/10 * * * *', scheduledTime: Date.now(), noRetry() {} } as ScheduledController, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });
});
