// The receiver, the queue listener and the catch-up, with an in-memory KV.
import { assert, assertEquals } from '@std/assert';
import { PurpleumeClient, signWebhook } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';

import { handleEvent, participantsIn } from './handle.ts';
import { createHandler } from './main.ts';
import { catchUp } from './pipeline.ts';

const SECRET = 'whsec_test_secret_for_the_tests';
const now = () => Math.floor(Date.now() / 1000);
let n = 0;

function event(type: string, data: Record<string, unknown>, created = now()): WebhookEvent {
  return { id: `evt_test_${++n}`, type, created, region: 'global', project: 'prj_test', apiVersion: '2026-11-01', data } as WebhookEvent;
}
const joined = (room: string, identity: string, created?: number) =>
  event('participant.joined', { room: { name: room, sid: 'RM_1' }, participant: { sid: `PA_${identity}`, identity } }, created);
const left = (room: string, identity: string, created?: number) =>
  event(
    'participant.left',
    { room: { name: room, sid: 'RM_1' }, participant: { sid: `PA_${identity}`, identity }, reason: 'left' },
    created,
  );

function deliver(handler: (r: Request) => Promise<Response>, body: string, signature: string) {
  return handler(
    new Request('http://localhost/webhooks/purpleume', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'purpleume-signature': signature },
      body,
    }),
  );
}

/** Opens an in-memory KV whose queue hands each message to `seen`. */
async function kvWithQueue(seen: WebhookEvent[]): Promise<Deno.Kv> {
  const kv = await Deno.openKv(':memory:');
  kv.listenQueue((e: WebhookEvent) => {
    seen.push(e);
  });
  return kv;
}
async function waitFor(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

Deno.test('a signed delivery is recorded and queued once; a repeat gets 200 and nothing more', async () => {
  const seen: WebhookEvent[] = [];
  const kv = await kvWithQueue(seen);
  const handler = createHandler(kv, SECRET);
  const body = JSON.stringify(joined('lobby', 'aiko'));
  const res = await deliver(handler, body, signWebhook(body, SECRET, now()));
  assertEquals([res.status, await res.text()], [200, 'ok']);
  const again = await deliver(handler, body, signWebhook(body, SECRET, now()));
  assertEquals([again.status, await again.text()], [200, 'duplicate']);
  await waitFor(() => seen.length === 1);
  await new Promise((r) => setTimeout(r, 200));
  assertEquals(seen.length, 1);
  kv.close();
});

Deno.test('a wrong secret, a changed body, an old timestamp and no header are refused', async () => {
  const seen: WebhookEvent[] = [];
  const kv = await kvWithQueue(seen);
  const handler = createHandler(kv, SECRET);
  const body = JSON.stringify(joined('lobby', 'ben'));
  for (
    const [b, sig] of [
      [body, signWebhook(body, 'whsec_someone_else', now())],
      [body + ' ', signWebhook(body, SECRET, now())],
      [body, signWebhook(body, SECRET, now() - 600)],
      [body, ''],
    ]
  ) {
    const res = await deliver(handler, b, sig);
    assertEquals(res.status, 400);
    await res.body?.cancel();
  }
  assertEquals((await kv.get(['events', JSON.parse(body).id])).versionstamp, null);
  kv.close();
});

Deno.test('two v1 values (during a secret rotation) are accepted', async () => {
  const kv = await kvWithQueue([]);
  const body = JSON.stringify(event('webhook.test', {}));
  const res = await deliver(createHandler(kv, SECRET), body, signWebhook(body, ['whsec_old_secret', SECRET], now()));
  assertEquals(res.status, 200);
  await res.body?.cancel();
  kv.close();
});

Deno.test('without the secret it answers 500, and /healthz 200', async () => {
  const kv = await Deno.openKv(':memory:');
  const handler = createHandler(kv, '');
  assertEquals((await handler(new Request('http://localhost/healthz'))).status, 200);
  const res = await deliver(handler, '{}', 't=1,v1=00');
  assertEquals(res.status, 500);
  await res.body?.cancel();
  kv.close();
});

Deno.test('presence keeps the newest event per person, whatever the order', async () => {
  const kv = await Deno.openKv(':memory:');
  const quiet = () => Promise.resolve();
  const t = now();
  await handleEvent(kv, joined('standup', 'aiko', t), quiet);
  await handleEvent(kv, left('standup', 'ben', t + 5), quiet);
  await handleEvent(kv, joined('standup', 'ben', t + 1), quiet); // older than the left: ignored
  await handleEvent(kv, joined('standup', 'chen', t + 2), quiet);
  await handleEvent(kv, joined('standup', 'chen', t + 2), quiet); // a repeat changes nothing
  assertEquals((await participantsIn(kv, 'standup')).sort(), ['aiko', 'chen']);
  await handleEvent(kv, event('room.finished', { room: { name: 'standup', sid: 'RM_1' } }, t + 10), quiet);
  assertEquals(await participantsIn(kv, 'standup'), []);
  kv.close();
});

Deno.test('room.started posts to the team chat, and a failed post throws so the queue retries', async () => {
  const kv = await Deno.openKv(':memory:');
  const lines: string[] = [];
  await handleEvent(kv, event('room.started', { room: { name: 'sales-call', sid: 'RM_2' } }), (text) => {
    lines.push(text);
    return Promise.resolve();
  });
  assertEquals(lines, ['Room sales-call has started.']);
  let threw = false;
  try {
    await handleEvent(kv, event('room.started', { room: { name: 'x', sid: 'RM_3' } }), () => Promise.reject(new Error('503')));
  } catch {
    threw = true;
  }
  assert(threw);
  kv.close();
});

Deno.test('the catch-up queues only the events the webhook missed', async () => {
  const seen: WebhookEvent[] = [];
  const kv = await kvWithQueue(seen);
  const delivered = joined('lobby', 'dan');
  const body = JSON.stringify(delivered);
  await (await deliver(createHandler(kv, SECRET), body, signWebhook(body, SECRET, now()))).body?.cancel();
  const missed = left('lobby', 'dan');
  const pages = [
    { data: [delivered], nextCursor: 'page2' },
    { data: [missed], nextCursor: null },
  ];
  const urls: string[] = [];
  const client = new PurpleumeClient({
    apiSecret: 'pum_sk_01ARZ3NDEKTSV4RRFFQ69G5FAV_' + 'A'.repeat(43),
    fetch: (input) => {
      urls.push(String(input instanceof Request ? input.url : input));
      return Promise.resolve(Response.json(pages[urls.length - 1]));
    },
  });
  assertEquals(await catchUp(kv, client), { listed: 2, queued: 1 });
  assert(urls[0].includes('/v1/events?') && urls[0].includes('since='));
  assert(urls[1].includes('cursor=page2'));
  await waitFor(() => seen.length === 2);
  assertEquals(seen.map((e) => e.id), [delivered.id, missed.id]);
  kv.close();
});
