import { cookieOf, request } from './helpers';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { kv, MemoryKv, setKv } from '../lib/kv';
import { getMember, saveMember, type Member } from '../lib/members';
import { setRest, type Rest } from '../lib/purpleume';
import { removeFromLive } from '../lib/server';
import { createCheckout, createPortal, type StripeApi } from '../lib/stripe';
import { POST as signIn } from '../app/api/session/route';
import { GET as me } from '../app/api/me/route';
import { POST as token } from '../app/api/token/route';
import { POST as hostSignIn } from '../app/api/host/sign-in/route';
import { POST as hostToken } from '../app/api/host/token/route';

process.env.HOST_PASSCODE = 'host passcode for tests';
process.env.STRIPE_PRICE_MEMBER = 'price_member';
process.env.STRIPE_PRICE_SPEAKER = 'price_speaker';

let removed: [string, string][] = [];
beforeEach(() => {
  setKv(new MemoryKv());
  removed = [];
  setRest({ participants: { remove: async (room: string, identity: string) => void removed.push([room, identity]) } } as unknown as Rest);
});

async function signedIn(email = 'ana@example.com'): Promise<{ cookie: string; member: Member }> {
  const res = await signIn(request('/api/session', [], { email }));
  assert.equal(res.status, 204);
  const cookie = cookieOf(res);
  const id = (await kv().get<string>(`email:${email}`))!;
  return { cookie, member: (await getMember(kv(), id))! };
}
const grantsOf = async (res: Response) => decodeToken((await res.json()).token).claims;

test('no subscription, no token; active member plan watches, speaker plan may publish camera and microphone', async () => {
  const { cookie, member } = await signedIn();
  assert.equal((await token(request('/api/token', [], {}))).status, 401);
  assert.equal((await token(request('/api/token', [cookie], {}))).status, 403);

  await saveMember(kv(), { ...member, status: 'active', plan: 'member' });
  const viewer = await grantsOf(await token(request('/api/token', [cookie], {})));
  assert.equal(viewer.room, 'members-live');
  assert.equal(viewer.sub, member.id);
  assert.deepEqual(viewer.grants, { publish: false, subscribe: true, message: true });
  assert.equal(viewer.exp - viewer.iat, 300);

  await saveMember(kv(), { ...member, status: 'trialing', plan: 'speaker' });
  assert.deepEqual((await grantsOf(await token(request('/api/token', [cookie], {})))).grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true });

  for (const status of ['past_due', 'canceled', 'incomplete', 'unpaid']) {
    await saveMember(kv(), { ...member, status, plan: 'speaker' });
    assert.equal((await token(request('/api/token', [cookie], {}))).status, 403, status);
  }
  assert.deepEqual(await (await me(request('/api/me', [cookie]))).json(), { email: 'ana@example.com', status: 'unpaid', plan: 'speaker', access: false, canManage: false });
});

test('the host token needs the host cookie; a member cookie or a forged one does not do', async () => {
  const { cookie } = await signedIn();
  assert.equal((await hostToken(request('/x', [cookie], {}))).status, 403);
  assert.equal((await hostSignIn(request('/x', [], { passcode: 'nope' }))).status, 403);
  const forged = `ss-host=${Buffer.from(JSON.stringify({ role: 'host', exp: 9e9 })).toString('base64url')}.x`;
  assert.equal((await hostToken(request('/x', [forged], {}))).status, 403);
  const host = cookieOf(await hostSignIn(request('/x', [], { passcode: 'host passcode for tests' })));
  const claims = await grantsOf(await hostToken(request('/x', [host], {})));
  assert.equal(claims.sub, 'host');
  assert.deepEqual(claims.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true });
  assert.equal((await signIn(request('/api/session', [], { email: 'not an email' }))).status, 400);
});

test('Checkout is a subscription with the member id in its metadata; the portal needs a customer', async () => {
  const { member } = await signedIn();
  const calls: unknown[] = [];
  const api: StripeApi = {
    checkout: { sessions: { create: async (params: unknown) => (calls.push(params), { url: 'https://checkout.stripe.test/c/1' }) } },
    billingPortal: { sessions: { create: async (params: unknown) => (calls.push(params), { url: 'https://billing.stripe.test/p/1' }) } },
  } as unknown as StripeApi;
  assert.equal(await createCheckout(api, member, 'speaker', 'https://app.test'), 'https://checkout.stripe.test/c/1');
  assert.deepEqual(calls[0], {
    mode: 'subscription',
    line_items: [{ price: 'price_speaker', quantity: 1 }],
    customer_email: 'ana@example.com',
    client_reference_id: member.id,
    subscription_data: { metadata: { memberId: member.id } },
    success_url: 'https://app.test/?checkout=done',
    cancel_url: 'https://app.test/',
  });
  assert.equal(await createPortal(api, member, 'https://app.test'), null);
  assert.equal(await createPortal(api, { ...member, customerId: 'cus_1' }, 'https://app.test'), 'https://billing.stripe.test/p/1');
  assert.deepEqual(calls[1], { customer: 'cus_1', return_url: 'https://app.test/' });
});

test('removeFromLive removes the identity from the live room; not_found is fine', async () => {
  const { member } = await signedIn();
  await removeFromLive(member);
  assert.deepEqual(removed, [['members-live', member.id]]);
  setRest({ participants: { remove: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'not in the room' }); } } } as unknown as Rest);
  await removeFromLive(member);
});
