'use client';

// Pieces shared by the bidder's and the auctioneer's pages.
import { useCallback, useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { useMessages, useRoomEvent } from '@purpleume/react';

import { parseState, type AuctionState, type Lot } from '@/lib/auction';

export function describe(err: Error): string {
  if (err instanceof PurpleumeError && err.code === 'limit_exceeded') return 'The auction room is full for the plan of this account.';
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

export async function getToken(): Promise<string> {
  const res = await fetch('/api/token', { method: 'POST' });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
  return answer.token;
}

export const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

/**
 * The auction's state: loaded from the server when the page joins, then kept
 * up to date by the server's "auction" messages. Messages are not stored:
 * one sent before this page's messages were open never reaches it, so the
 * page loads the state again at that moment. A message whose `seq` is not
 * the next one means one was missed: the page loads the state again.
 */
export function useAuction(): { state: AuctionState | null; update: (s: AuctionState) => void } {
  const [state, setState] = useState<AuctionState | null>(null);
  const last = useRef(-1);
  const update = useCallback((s: AuctionState) => {
    if (s.seq <= last.current) return; // older than what the page shows
    last.current = s.seq;
    setState(s);
  }, []);
  const load = useCallback(async () => {
    const res = await fetch('/api/lot');
    if (res.ok) update(await res.json());
  }, [update]);

  // Load when the page joins, and again once its messages are open (anything
  // announced before that did not reach it) and after a reconnect.
  useEffect(() => void load(), [load]);
  useRoomEvent('messagesState', (e) => e.state === 'open' && void load());
  useRoomEvent('reconnected', () => void load());

  const { messages } = useMessages('auction', { limit: 20 });
  const seen = useRef(-1);
  useEffect(() => {
    for (const m of messages) {
      if (m.id <= seen.current) continue;
      seen.current = m.id;
      // From the server only: a participant's message has `from`.
      if (m.from) continue;
      const s = parseState(m.payload);
      if (!s) continue;
      if (last.current >= 0 && s.seq > last.current + 1) void load();
      else update(s);
    }
  }, [messages, load, update]);

  return { state, update };
}

export function LotPanel({ lot, me }: { lot: Lot | null; me?: string }) {
  if (!lot) return <p className="muted">No lot yet. The auction starts soon.</p>;
  return (
    <section className="lot" aria-label="Lot">
      <h2 id="item">{lot.item}</h2>
      <p id="status" className={lot.status}>
        {lot.status === 'open' ? 'Bidding is open' : lot.status === 'sold' ? `Sold to ${lot.high?.name}` : 'Not sold'}
      </p>
      <p id="high" className="high">
        {lot.high ? (
          <>
            {money(lot.high.amount)} by {lot.high.bidder === me ? 'you' : lot.high.name}
          </>
        ) : (
          <>Starting at {money(lot.startPrice)}</>
        )}
      </p>
      <p className="muted">
        {lot.bids} bids, increment {money(lot.increment)}
      </p>
    </section>
  );
}
