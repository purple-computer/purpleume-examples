// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import { signWebhook } from '@purpleume/server';

const SECRET = 'whsec_test_0123456789abcdef0123456789abcdef';
process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
const { POST } = await import('../api/webhooks.js');

let n = 0;
const event = (type, data) => ({ id: `evt_test${++n}`, type, created: 1794787200, region: 'global', project: 'prj_test', apiVersion: '2026-11-15', data });
const data = { room: { name: 'support-call', sid: 'rm_01TEST' }, participant: { sid: 'pa_01TEST', identity: 'user-42' } };
function delivery(body, { secret = SECRET, at = Math.floor(Date.now() / 1000), sent } = {}) {
  const raw = JSON.stringify(body);
  return new Request('http://localhost/api/webhooks', { method: 'POST', headers: { 'purpleume-signature': signWebhook(raw, secret, at) }, body: sent ?? raw });
}
afterEach(() => vi.restoreAllMocks());

test('a signed delivery is handled once, even when delivered twice', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const body = event('participant.joined', data);
  expect((await POST(delivery(body))).status).toBe(204);
  expect((await POST(delivery(body))).status).toBe(204);
  expect(log.mock.calls).toEqual([['[webhook] participant.joined (was Microsoft.Communication.CallParticipantAdded) support-call user-42']]);
});

test('another secret, an old timestamp or a changed body is refused', async () => {
  const body = event('room.started', data);
  expect((await POST(delivery(body, { secret: 'whsec_other_secret_0000000000000000' }))).status).toBe(400);
  expect((await POST(delivery(body, { at: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(400);
  expect((await POST(delivery(body, { sent: JSON.stringify(body, null, 2) }))).status).toBe(400);
});

test('other event types are accepted and ignored', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  expect((await POST(delivery(event('moderation.flagged', data)))).status).toBe(204);
  expect(log).not.toHaveBeenCalled();
});
