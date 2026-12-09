import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ApiError, decodeToken } from '@purpleume/server';

import { request } from './helpers';
import { setRest, type Rest } from '../lib/purpleume';
import { MemoryStore, setStore } from '../lib/store';
import { POST as register } from '../app/api/bidder/route';
import { POST as signIn } from '../app/api/auctioneer/sign-in/route';
import { POST as openLot } from '../app/api/auctioneer/lot/route';
import { POST as closeLot } from '../app/api/auctioneer/close/route';
import { POST as bid } from '../app/api/bid/route';
import { POST as token } from '../app/api/token/route';
import { GET as lot } from '../app/api/lot/route';

process.env.AUCTIONEER_PASSCODE = 'auctioneer passcode for tests';

let sent: { room: string; topic?: string; payload: string }[] = [];
beforeEach(() => {
  setStore(new MemoryStore());
  sent = [];
  setRest({ rooms: { sendMessage: async (room: string, m: { topic?: string; payload: string }) => void sent.push({ room, ...m }) } } as unknown as Rest);
});

const as = (cookie: string, body?: unknown, method = 'POST') =>
  new Request('http://localhost/x', { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
async function bidder(name: string): Promise<string> {
  const res = await register(request('/api/bidder', null, { name }));
  assert.equal(res.status, 204);
  return res.headers.get('set-cookie')!.split(';')[0];
}
async function auctioneer(): Promise<string> {
  const res = await signIn(request('/api/auctioneer/sign-in', null, { passcode: 'auctioneer passcode for tests' }));
  assert.equal(res.status, 204);
  return res.headers.get('set-cookie')!.split(';')[0];
}

test('the auctioneer publishes; a bidder only watches and sends no room messages', async () => {
  const a = decodeToken((await (await token(as(await auctioneer()))).json()).token).claims;
  assert.equal(a.room, 'live-auction');
  assert.equal(a.sub, 'auctioneer');
  assert.deepEqual(a.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  const b = decodeToken((await (await token(as(await bidder('Ana')))).json()).token).claims;
  assert.match(b.sub, /^b-[0-9a-f-]{36}$/);
  assert.equal(b.name, 'Ana');
  assert.deepEqual(b.grants, { publish: false, subscribe: true, sources: [], message: false });
  assert.equal((await token(request('/api/token', null))).status, 401);
});

test('accepted bids are announced to the room from the server; refused ones are not', async () => {
  const auc = await auctioneer();
  const ana = await bidder('Ana');
  const bo = await bidder('Bo');
  assert.equal((await bid(as(ana, { amount: 100 }))).status, 409); // no lot yet
  assert.equal((await openLot(as(auc, { item: ' Blue  vase ', startPrice: 100, increment: 10 }))).status, 200);

  const ok = await bid(as(ana, { amount: 100 }));
  assert.equal(ok.status, 200);
  const low = await bid(as(bo, { amount: 105 }));
  assert.equal(low.status, 409);
  assert.deepEqual(await low.json(), { error: 'outbid', minimum: 110 });
  assert.equal((await bid(as(bo, { amount: 12.5 }))).status, 400);
  assert.equal((await bid(as(bo, { amount: 120 }))).status, 200);
  assert.equal((await closeLot(as(auc))).status, 200);

  assert.deepEqual(
    sent.map((m) => [m.room, m.topic, JSON.parse(m.payload).seq, JSON.parse(m.payload).lot.high?.amount ?? null, JSON.parse(m.payload).lot.status]),
    [
      ['live-auction', 'auction', 1, null, 'open'],
      ['live-auction', 'auction', 2, 100, 'open'],
      ['live-auction', 'auction', 3, 120, 'open'],
      ['live-auction', 'auction', 4, 120, 'sold'],
    ],
  );
  assert.equal(JSON.parse(sent[0].payload).lot.item, 'Blue vase');
  const now = await (await lot(as(ana, undefined, 'GET'))).json();
  assert.equal(now.lot.high.name, 'Bo');
});

test('only the auctioneer opens and closes lots; only bidders bid', async () => {
  const ana = await bidder('Ana');
  const auc = await auctioneer();
  assert.equal((await openLot(as(ana, { item: 'x', startPrice: 1, increment: 1 }))).status, 403);
  assert.equal((await closeLot(as(ana))).status, 403);
  assert.equal((await openLot(as(auc, { item: '', startPrice: 1, increment: 1 }))).status, 400);
  await openLot(as(auc, { item: 'x', startPrice: 1, increment: 1 }));
  assert.equal((await openLot(as(auc, { item: 'y', startPrice: 1, increment: 1 }))).status, 409);
  assert.equal((await bid(as(auc, { amount: 5 }))).status, 401);
  assert.equal((await bid(request('/api/bid', null, { amount: 5 }))).status, 401);
  assert.equal((await signIn(request('/x', null, { passcode: 'nope' }))).status, 403);
});

test('a bid still counts when nobody is in the room to hear it', async () => {
  setRest({ rooms: { sendMessage: async () => { throw new ApiError({ status: 404, code: 'not_found', message: 'no such room' }); } } } as unknown as Rest);
  const auc = await auctioneer();
  await openLot(as(auc, { item: 'x', startPrice: 1, increment: 1 }));
  assert.equal((await bid(as(await bidder('Ana'), { amount: 5 }))).status, 200);
});
