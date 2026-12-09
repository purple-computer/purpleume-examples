// Where the auction lives: memory (one process: `npm run dev`, `npm start`,
// Render with one instance) or Upstash Redis (Vercel, where each request may
// run in a new instance). Each change is one atomic step, so two bids that
// arrive together cannot both win.
import { Redis } from '@upstash/redis';

import { applyBid, type AuctionState, type Bid, type BidResult, type Lot } from './auction';
import { ConfigError } from './errors';
import { RedisStore } from './redis-store';

export interface Store {
  state(): Promise<AuctionState>;
  /** Opens a new lot; null while another one is open. */
  openLot(item: string, startPrice: number, increment: number): Promise<AuctionState | null>;
  /** Closes the open lot: sold with a bid, unsold without; null when none is open. */
  closeLot(): Promise<AuctionState | null>;
  placeBid(bid: Bid): Promise<BidResult>;
}

/** The auction in this process's memory. JavaScript runs one request's code at a time, so each method is atomic. */
export class MemoryStore implements Store {
  private seq = 0;
  private lot: Lot | null = null;

  async state(): Promise<AuctionState> {
    return { seq: this.seq, lot: this.lot && structuredClone(this.lot) };
  }
  async openLot(item: string, startPrice: number, increment: number): Promise<AuctionState | null> {
    if (this.lot?.status === 'open') return null;
    this.lot = { item, startPrice, increment, status: 'open', high: null, bids: 0 };
    this.seq++;
    return this.state();
  }
  async closeLot(): Promise<AuctionState | null> {
    if (this.lot?.status !== 'open') return null;
    this.lot.status = this.lot.high ? 'sold' : 'unsold';
    this.seq++;
    return this.state();
  }
  async placeBid(bid: Bid): Promise<BidResult> {
    const result = applyBid(this.lot, bid);
    if (!result.ok) return result;
    this.lot = result.lot;
    this.seq++;
    return { ok: true, state: await this.state() };
  }
}

const g = globalThis as typeof globalThis & { liveAuctionStore?: Store };

export function store(): Store {
  if (g.liveAuctionStore) return g.liveAuctionStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.liveAuctionStore = new RedisStore(new Redis({ url, token }));
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.liveAuctionStore = new MemoryStore();
  return g.liveAuctionStore;
}

/** For the tests. */
export function setStore(s: Store): void {
  g.liveAuctionStore = s;
}
