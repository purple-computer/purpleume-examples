import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signWebhook } from '@purpleume/server';

import { createWebhookHandler } from '../api/webhook.js';
import { config, format, handleEvent, post, toolOf } from '../lib/alerts.js';
import { MemoryStore } from '../lib/store.js';

const SECRET = 'whsec_test_0123456789abcdef';
const SLACK = 'https://hooks.slack.com/services/T000/B000/XXXX';
const DISCORD = 'https://discord.com/api/webhooks/123/abc';
const DISCORD_SEXUAL = 'https://discord.com/api/webhooks/456/restricted';

// A delivery as purpleUMe sends it (the shape of GET /v1/events too).
let seq = 0;
const flagged = (over = {}) => ({
  id: `evt_${++seq}`, type: 'moderation.flagged', created: 1796000000, region: 'global', project: 'prj_test', apiVersion: '2026-11-01',
  data: {
    incidentId: `inc_${seq}`,
    room: { name: 'call-1', sid: 'rm_1' },
    participant: { sid: 'pa_1', identity: 'sam' },
    track: { sid: 'tr_1', kind: 'video', source: 'camera' },
    category: 'violence', score: 0.8697, action: 'block', processedIn: 'ams',
    ...over,
  },
});
function delivery(event, { secret = SECRET, at = new Date(), body } = {}) {
  const raw = body ?? JSON.stringify(event);
  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Purpleume-Signature': signWebhook(raw, secret, at), 'Purpleume-Event-Id': event.id },
    body: raw,
  });
}
function setup({ env = { ALERT_WEBHOOK_URL: SLACK, ADMIN_ROOM_URL: 'https://admin.example.com/rooms/{room}' }, fail = () => false } = {}) {
  const store = new MemoryStore();
  const sent = [];
  const send = async (url, body) => {
    if (fail()) throw new Error('channel down');
    sent.push({ url, body });
  };
  const handler = createWebhookHandler({ secret: () => SECRET, store: () => store, handle: (event, deps) => handleEvent(event, { ...deps, send, cfg: config(env) }) });
  return { handler, store, sent };
}
const status = async (res) => (await res.json()).status;

test('a flag becomes one Slack message with the room, identity, category, action and link', async () => {
  const { handler, sent } = setup();
  const res = await handler(delivery(flagged()));
  assert.equal(res.status, 200);
  assert.equal(await status(res), 'posted');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, SLACK);
  const text = sent[0].body.blocks[0].text.text;
  assert.match(sent[0].body.text, /Moderation flagged violence video/);
  assert.match(text, /Room: call-1/);
  assert.match(text, /Participant: sam/);
  assert.match(text, /Score: 0\.87/);
  assert.match(text, /Action: block \(stopped by the server/);
  assert.match(text, /<https:\/\/admin\.example\.com\/rooms\/call-1\|Open in the admin page>/);
});

test('a repeated delivery posts nothing a second time', async () => {
  const { handler, sent } = setup();
  const e = flagged({ room: { name: 'call-twice' } });
  await handler(delivery(e));
  const again = await handler(delivery(e));
  assert.equal(again.status, 200);
  assert.equal(await status(again), 'duplicate');
  assert.equal(sent.length, 1);
});

test('sexual goes to the restricted channel, the rest to the main one, formatted for Discord', async () => {
  const { handler, sent } = setup({ env: { ALERT_WEBHOOK_URL: DISCORD, ALERT_WEBHOOK_URL_SEXUAL: DISCORD_SEXUAL } });
  await handler(delivery(flagged({ room: { name: 'a' }, category: 'sexual', action: 'disconnect' })));
  await handler(delivery(flagged({ room: { name: 'b' }, category: 'dangerous', action: 'notify' })));
  assert.deepEqual(sent.map((s) => s.url), [DISCORD_SEXUAL, DISCORD]);
  const [first, second] = sent.map((s) => s.body);
  assert.deepEqual(first.allowed_mentions, { parse: [] });
  assert.equal(first.embeds[0].title, 'Moderation flagged sexual video');
  assert.match(first.embeds[0].description, /publisher removed from the room/);
  assert.notEqual(first.embeds[0].color, second.embeds[0].color, 'notify is not shown as urgent');
});

test('a noisy room becomes one message, and the next one says how many were held back', async () => {
  const { handler, store, sent } = setup({ env: { ALERT_WEBHOOK_URL: SLACK, ROOM_ALERT_WINDOW_SECONDS: '60' } });
  const room = { name: 'noisy' };
  assert.equal(await status(await handler(delivery(flagged({ room })))), 'posted');
  assert.equal(await status(await handler(delivery(flagged({ room })))), 'held');
  assert.equal(await status(await handler(delivery(flagged({ room })))), 'held');
  assert.equal(await status(await handler(delivery(flagged({ room: { name: 'other' } })))), 'posted', 'other rooms are not held');
  // The window ends: the next flag posts and reports the two in between.
  const later = await store.roomFlag('noisy', 60, Date.now() + 61_000);
  assert.deepEqual(later, { post: true, held: 2 });
  assert.equal(sent.length, 2);
});

test('a failing channel releases the id and the window, so the retry posts', async () => {
  let down = true;
  const { handler, sent } = setup({ fail: () => down });
  const e = flagged({ room: { name: 'retry' } });
  assert.equal((await handler(delivery(e))).status, 500);
  down = false;
  assert.equal(await status(await handler(delivery(e))), 'posted');
  assert.equal(sent.length, 1);
});

test('unavailable, recovered and paused are posted without a window', async () => {
  const { handler, sent } = setup();
  const base = { project: 'prj_test', apiVersion: '2026-11-01', created: 1796000000, region: 'global' };
  await handler(delivery({ ...base, id: 'evt_u', type: 'moderation.unavailable', data: { failMode: 'closed', affectedRooms: 3 } }));
  await handler(delivery({ ...base, id: 'evt_r', type: 'moderation.recovered', data: { failMode: 'closed', affectedRooms: 3 } }));
  await handler(delivery({ ...base, id: 'evt_p', type: 'moderation.paused', data: { account: 'acc_1', reason: 'quota', room: null, resumesAt: null, usedMinutes: 60, limitMinutes: 60 } }));
  assert.equal(sent.length, 3);
  assert.match(sent[0].body.blocks[0].text.text, /held back until moderation recovers/);
  assert.match(sent[0].body.blocks[0].text.text, /Rooms affected: 3/);
  assert.match(sent[1].body.text, /Moderation works again/);
  assert.match(sent[2].body.blocks[0].text.text, /60 of 60 minutes/);
});

test('webhook.test reaches the channel; other event types are accepted and ignored', async () => {
  const { handler, sent } = setup();
  const t = { id: 'evt_t', type: 'webhook.test', created: 1796000000, region: null, project: 'prj_test', apiVersion: '2026-11-01', data: { message: 'hi' } };
  assert.equal(await status(await handler(delivery(t))), 'posted');
  const joined = { ...t, id: 'evt_j', type: 'participant.joined', region: 'global', data: { room: { name: 'r' }, participant: { identity: 'x' } } };
  assert.equal(await status(await handler(delivery(joined))), 'ignored');
  assert.equal(sent.length, 1);
});

test('an identity cannot ping the channel', () => {
  const alert = { title: 'Moderation flagged violence video', lines: ['Participant: <!channel> @everyone'], link: '', urgent: true };
  const slack = format(alert, 'slack');
  assert.doesNotMatch(slack.blocks[0].text.text, /<!channel>/);
  assert.match(slack.blocks[0].text.text, /&lt;!channel&gt;/);
  assert.deepEqual(format(alert, 'discord').allowed_mentions, { parse: [] });
});

test('the tool is told from the URL', () => {
  assert.equal(toolOf(SLACK), 'slack');
  assert.equal(toolOf(DISCORD), 'discord');
  assert.equal(toolOf('https://chat.example.com/hooks/1'), 'text');
  assert.equal(toolOf('not a url'), 'text');
  assert.deepEqual(Object.keys(format({ title: 't', lines: ['a'], link: '' }, 'text')), ['text']);
});

test('a 429 with a short Retry-After is waited out once', async () => {
  const real = globalThis.fetch;
  const answers = [new Response('', { status: 429, headers: { 'retry-after': '1' } }), new Response('ok')];
  const waits = [];
  globalThis.fetch = async () => answers.shift();
  try {
    await post(SLACK, { text: 'x' }, { wait: async (ms) => waits.push(ms) });
    assert.deepEqual(waits, [1000]);
    globalThis.fetch = async () => new Response('', { status: 429, headers: { 'retry-after': '30' } });
    await assert.rejects(post(SLACK, { text: 'x' }, { wait: async () => {} }), /slack answered 429/);
  } finally {
    globalThis.fetch = real;
  }
});

test('the signature is checked on the raw body before anything runs', async () => {
  const { handler, sent } = setup();
  const e = flagged({ room: { name: 'sig' } });
  assert.equal((await handler(delivery(e, { secret: 'whsec_wrong' }))).status, 400);
  const signed = delivery(e);
  const reformatted = new Request(signed.url, { method: 'POST', headers: signed.headers, body: JSON.stringify(e, null, 2) });
  assert.equal((await handler(reformatted)).status, 400);
  assert.equal((await handler(delivery(e, { at: new Date(Date.now() - 10 * 60_000) }))).status, 400);
  assert.equal((await handler(new Request('http://localhost/api/webhook', { method: 'POST', body: JSON.stringify(e) }))).status, 400);
  assert.equal(sent.length, 0);
});

test('without a channel the event is accepted and logged', async () => {
  const { handler, sent } = setup({ env: {} });
  assert.equal(await status(await handler(delivery(flagged({ room: { name: 'none' } })))), 'no_channel');
  assert.equal(sent.length, 0);
});

test('ALERT_FORMAT picks the format for a URL that does not tell', async () => {
  const { handler, sent } = setup({ env: { ALERT_WEBHOOK_URL: 'https://chat.example.com/hooks/abc', ALERT_FORMAT: 'slack' } });
  await handler(delivery(flagged({ room: { name: 'fmt' } })));
  assert.ok(Array.isArray(sent[0].body.blocks));
});
