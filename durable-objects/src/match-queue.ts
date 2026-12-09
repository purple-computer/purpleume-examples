// MatchQueue: one Durable Object that knows who is waiting and pairs them.
// A Durable Object runs one request at a time, so the pairing needs no locks.
// The waiting sockets use the hibernation API: while nobody new arrives, the
// object can be evicted from memory and the sockets stay open.
import { DurableObject } from 'cloudflare:workers';

import type { Env } from './index';
import { mintToken, removeWithBan } from './purpleume';

/** What each socket carries across hibernation. */
type Waiting = { identity: string; ip: string; since: number; state: 'waiting' | 'pairing' };
/** A pair, stored under pair:<room>, so the token and report routes know who is in it. */
type Pair = { room: string; a: { identity: string; ip: string }; b: { identity: string; ip: string }; expires: number };

export const BAN_MS = 24 * 3600 * 1000;
/** The same two people are not paired again for this long. */
export const RECENT_MS = 10 * 60 * 1000;
/** How long a pair can ask for tokens (a reconnect) and report each other. */
const PAIR_MS = 2 * 3600 * 1000;

export class MatchQueue extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** The WebSocket upgrade from the Worker, with the visitor's identity and IP in headers it set. */
  async fetch(request: Request): Promise<Response> {
    const identity = request.headers.get('x-visitor')!;
    const ip = request.headers.get('x-visitor-ip') ?? '';
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    if (await this.isBanned(identity, ip)) {
      server.send(JSON.stringify({ type: 'banned' }));
      server.close(4003, 'banned');
    } else {
      server.serializeAttachment({ identity, ip, since: Date.now(), state: 'waiting' } satisfies Waiting);
      server.send(JSON.stringify({ type: 'waiting' }));
      await this.pairUp();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    // The visitor left the queue. A closed socket drops out of getWebSockets().
    ws.close(code === 1005 ? 1000 : code, 'bye');
  }

  // purpleume:excerpt start
  /** Pairs the two longest-waiting visitors who may meet, until no such two are left. */
  async pairUp(): Promise<void> {
    for (;;) {
      const waiting = this.ctx
        .getWebSockets()
        .filter((ws) => ws.readyState === WebSocket.OPEN)
        .map((ws) => ({ ws, w: ws.deserializeAttachment() as Waiting }))
        .filter(({ w }) => w?.state === 'waiting')
        .sort((x, y) => x.w.since - y.w.since);
      let found: [(typeof waiting)[number], (typeof waiting)[number]] | undefined;
      for (let i = 0; i < waiting.length && !found; i++) {
        for (let j = i + 1; j < waiting.length && !found; j++) {
          const [x, y] = [waiting[i]!, waiting[j]!];
          if (x.w.identity !== y.w.identity && !(await this.metRecently(x.w.identity, y.w.identity))) found = [x, y];
        }
      }
      if (!found) return;

      // Marked before the tokens are fetched: a visitor who arrives meanwhile cannot take these two.
      for (const { ws, w } of found) ws.serializeAttachment({ ...w, state: 'pairing' });
      const [x, y] = found;
      const room = `${this.env.ROOM_PREFIX || 'chat'}-${crypto.randomUUID()}`;
      const pair: Pair = { room, a: { identity: x.w.identity, ip: x.w.ip }, b: { identity: y.w.identity, ip: y.w.ip }, expires: Date.now() + PAIR_MS };
      await this.store({ [`pair:${room}`]: pair, [`recent:${[x.w.identity, y.w.identity].sort().join('|')}`]: Date.now() + RECENT_MS });
      try {
        // One token each, from POST /v1/tokens, for the new room.
        const tokens = await Promise.all(found.map(({ w }) => mintToken(this.env.PURPLEUME_API_SECRET, room, w.identity)));
        found.forEach(({ ws }, i) => {
          ws.send(JSON.stringify({ type: 'matched', room, token: tokens[i] }));
          ws.close(1000, 'matched');
        });
      } catch (err) {
        console.error(`Could not get tokens for ${room}:`, err);
        for (const { ws } of found) {
          ws.send(JSON.stringify({ type: 'error', error: 'Could not start the call. Try again.' }));
          ws.close(1011, 'token error');
        }
      }
    }
  }
  // purpleume:excerpt end

  /** A fresh token for someone already paired, when the SDK reconnects. */
  async token(identity: string, room: string): Promise<string | null> {
    const pair = await this.pairOf(room);
    if (!pair || (pair.a.identity !== identity && pair.b.identity !== identity)) return null;
    if (await this.isBanned(identity, '')) return null;
    return mintToken(this.env.PURPLEUME_API_SECRET, room, identity);
  }

  /** The reporter's peer leaves the call and the queue. False when there is no such pair. */
  async report(identity: string, room: string): Promise<boolean> {
    const pair = await this.pairOf(room);
    if (!pair) return false;
    const peer = pair.a.identity === identity ? pair.b : pair.b.identity === identity ? pair.a : null;
    if (!peer) return false;
    // Out of the queue first, so they stay out even if the REST call fails.
    await this.ban(peer.identity, peer.ip);
    await removeWithBan(this.env.PURPLEUME_API_SECRET, room, peer.identity);
    // A real service stores reports and reviews them. Here they go to the log.
    console.log(JSON.stringify({ event: 'report', room, reporter: identity, reported: peer.identity }));
    return true;
  }

  /** moderation.flagged from the webhook: the flagged person leaves the call and the queue. */
  async flagged(identity: string, room: string): Promise<void> {
    const pair = await this.pairOf(room);
    const ip = pair ? [pair.a, pair.b].find((p) => p.identity === identity)?.ip ?? '' : '';
    await this.ban(identity, ip);
    await removeWithBan(this.env.PURPLEUME_API_SECRET, room, identity);
  }

  private async ban(identity: string, ip: string): Promise<void> {
    const until = Date.now() + BAN_MS;
    await this.store({ [`ban:${identity}`]: until, ...(ip ? { [`banip:${ip}`]: until } : {}) });
    // A banned visitor who is waiting right now leaves the queue too.
    for (const ws of this.ctx.getWebSockets()) {
      const w = ws.deserializeAttachment() as Waiting | null;
      if (w && (w.identity === identity || (ip && w.ip === ip))) {
        ws.send(JSON.stringify({ type: 'banned' }));
        ws.close(4003, 'banned');
      }
    }
  }

  /** Stores entries that expire, and makes sure the alarm that deletes them is set. */
  private async store(entries: Record<string, unknown>): Promise<void> {
    await this.ctx.storage.put(entries);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 3600 * 1000);
  }

  /** Once an hour while anything is stored: delete what has expired. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const expired: string[] = [];
    for (const [key, value] of await this.ctx.storage.list<number | Pair>()) {
      const until = typeof value === 'number' ? value : value.expires;
      if (until < now) expired.push(key);
    }
    for (let i = 0; i < expired.length; i += 128) await this.ctx.storage.delete(expired.slice(i, i + 128));
    if ((await this.ctx.storage.list({ limit: 1 })).size > 0) await this.ctx.storage.setAlarm(now + 3600 * 1000);
  }

  private async isBanned(identity: string, ip: string): Promise<boolean> {
    return (await this.live(`ban:${identity}`)) !== undefined || (ip !== '' && (await this.live(`banip:${ip}`)) !== undefined);
  }

  private async metRecently(a: string, b: string): Promise<boolean> {
    return (await this.live(`recent:${[a, b].sort().join('|')}`)) !== undefined;
  }

  private async pairOf(room: string): Promise<Pair | undefined> {
    const pair = await this.ctx.storage.get<Pair>(`pair:${room}`);
    if (pair && pair.expires < Date.now()) {
      await this.ctx.storage.delete(`pair:${room}`);
      return undefined;
    }
    return pair;
  }

  /** A stored expiry time, or undefined once it has passed (and then deleted). */
  private async live(key: string): Promise<number | undefined> {
    const until = await this.ctx.storage.get<number>(key);
    if (until === undefined) return undefined;
    if (until < Date.now()) {
      await this.ctx.storage.delete(key);
      return undefined;
    }
    return until;
  }
}
