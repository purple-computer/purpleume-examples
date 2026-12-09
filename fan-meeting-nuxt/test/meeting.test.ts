// The event's logic with a stand-in for the REST client. No request goes to purpleUMe.
import { AccessToken, decodeToken } from '@purpleume/server';
import { beforeEach, describe, expect, test } from 'vitest';

import { MemoryKv } from '../server/lib/kv';
import { endTurn, current, fanToken, issueTickets, JOIN_WINDOW_MS, queued, redeem, setPaused, talentToken, tick, ticketById, ticketByCode, type Booth, type Rest, type Ticket } from '../server/lib/meeting';
import { endsAtHere, formatLeft } from '../app/utils/clock';
import { API_SECRET } from './secrets';

let booth: Booth;
let calls: unknown[][];
let inRoom: string[];

beforeEach(() => {
  calls = [];
  inRoom = [];
  const rest = {
    rooms: { sendMessage: async (...a: unknown[]) => void calls.push(['sendMessage', ...a]) },
    participants: {
      list: async (...a: unknown[]) => {
        calls.push(['list', ...a]);
        return { data: inRoom.map((identity) => ({ identity })), nextCursor: null };
      },
      remove: async (...a: unknown[]) => void calls.push(['remove', ...a]),
    },
  } as unknown as Rest;
  booth = { store: new MemoryKv(), rest, tokens: new AccessToken({ apiSecret: API_SECRET }), room: 'test-meet' };
});

async function queuedTickets(n: number, seconds = 60): Promise<Ticket[]> {
  const tickets = await issueTickets(booth.store, n, seconds);
  for (const [i, t] of tickets.entries()) await redeem(booth.store, t, `Fan ${i + 1}`);
  return tickets;
}
const status = async (t: Ticket) => (await ticketById(booth.store, t.id))!.status;
const fresh = async (t: Ticket) => (await ticketById(booth.store, t.id))!;

describe('tickets and the queue', () => {
  test('a code finds its ticket; redeeming twice keeps one place', async () => {
    const [t] = await issueTickets(booth.store, 1, 60);
    expect(await ticketByCode(booth.store, 'not-a-code')).toBeNull();
    expect((await ticketByCode(booth.store, t!.code))?.id).toBe(t!.id);
    await redeem(booth.store, t!, 'Ana');
    await redeem(booth.store, await fresh(t!), 'Ana');
    expect(await booth.store.list('queue')).toEqual([t!.id]);
    expect((await queued(booth.store)).map((q) => q.name)).toEqual(['Ana']);
  });
});

describe('tokens', () => {
  test('no token before the turn; at the turn a short token with the ticket identity, moderated', async () => {
    const [first, second] = await queuedTickets(2);
    expect(fanToken(booth, await fresh(first!))).toBeNull();
    await tick(booth);
    expect(await status(first!)).toBe('called');
    const { claims } = decodeToken(fanToken(booth, await fresh(first!))!);
    expect(claims.room).toBe('test-meet');
    expect(claims.sub).toBe(`fan-${first!.id}`);
    expect(claims.name).toBe('Fan 1');
    expect(claims.moderation).toBe(true);
    expect(claims.exp - claims.iat).toBe(60);
    expect(fanToken(booth, await fresh(second!))).toBeNull();
  });

  test("the talent's token", () => {
    const { claims } = decodeToken(talentToken(booth));
    expect([claims.sub, claims.room]).toEqual(['talent', 'test-meet']);
  });
});

describe('tick', () => {
  test('the countdown starts when the fan is in the room, with one message to both pages', async () => {
    const [t] = await queuedTickets(1, 30);
    await tick(booth, 1_000);
    await tick(booth, 4_000);
    expect(await status(t!)).toBe('called');
    inRoom.push(`fan-${t!.id}`);
    const live = await tick(booth, 8_000);
    expect(live?.status).toBe('live');
    expect(live?.endsAt).toBe(38_000);
    expect(calls.at(-1)).toEqual(['sendMessage', 'test-meet', { topic: 'turn', payload: JSON.stringify({ fan: `fan-${t!.id}`, endsAt: 38_000 }) }]);
    expect(calls.filter((c) => c[0] === 'sendMessage')).toHaveLength(1);
  });

  test('asks purpleUMe at most every two seconds', async () => {
    await queuedTickets(1);
    await tick(booth, 10_000);
    await tick(booth, 12_000);
    await tick(booth, 13_000);
    expect(calls.filter((c) => c[0] === 'list')).toHaveLength(1);
  });

  test('time up: the fan is removed with a ban, the ticket is used, and the next fan is called', async () => {
    const [first, second] = await queuedTickets(2, 30);
    inRoom.push(`fan-${first!.id}`);
    await tick(booth, 0);
    await tick(booth, 3_000); // live until 33_000
    expect((await tick(booth, 32_000))?.id).toBe(first!.id);
    const next = await tick(booth, 33_000);
    expect(calls.find((c) => c[0] === 'remove')).toEqual(['remove', 'test-meet', `fan-${first!.id}`, { ban: true }]);
    expect(await status(first!)).toBe('used');
    expect(next?.id).toBe(second!.id);
    expect(await status(second!)).toBe('called');
    expect(fanToken(booth, await fresh(first!))).toBeNull();
  });

  test('a fan who does not join in time keeps the ticket, and the next fan is called', async () => {
    const [first, second] = await queuedTickets(2);
    await tick(booth, 0);
    const next = await tick(booth, JOIN_WINDOW_MS + 5_000);
    expect(await status(first!)).toBe('unused');
    expect(next?.id).toBe(second!.id);
    // They can queue again with the same ticket.
    await redeem(booth.store, await fresh(first!), 'Fan 1');
    expect(await status(first!)).toBe('queued');
  });

  test('a paused queue calls nobody; ending the turn removes the fan', async () => {
    const [t] = await queuedTickets(1);
    await setPaused(booth.store, true);
    expect(await tick(booth)).toBeNull();
    await setPaused(booth.store, false);
    expect((await tick(booth))?.id).toBe(t!.id);
    await endTurn(booth, (await current(booth.store))!);
    expect(calls.at(-1)).toEqual(['remove', 'test-meet', `fan-${t!.id}`, { ban: true }]);
    expect(await status(t!)).toBe('used');
    expect(await current(booth.store)).toBeNull();
  });

  test('a fan who already left is not an error', async () => {
    const [t] = await queuedTickets(1);
    await tick(booth);
    booth.rest.participants.remove = async () => {
      throw Object.assign(new Error('not found'), { code: 'not_found' });
    };
    await endTurn(booth, (await current(booth.store))!);
    expect(await status(t!)).toBe('used');
  });
});

describe('the countdown on the page', () => {
  test('the later end time wins, on this computer\'s clock', () => {
    expect(endsAtHere(0, 0, 0)).toEqual({ endsAt: 0, source: '' });
    expect(endsAtHere(0, 50_000, 1_000)).toEqual({ endsAt: 49_000, source: 'message' });
    expect(endsAtHere(60_000, 50_000, 0)).toEqual({ endsAt: 60_000, source: 'poll' });
    expect(formatLeft(65)).toBe('1:05');
  });
});
