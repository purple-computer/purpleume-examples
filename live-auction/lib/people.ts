import { sessionOf } from './session';

export type Person = { role: 'auctioneer'; identity: string } | { role: 'bidder'; identity: string; name: string };

export function personOf(request: Request): Person | null {
  return sessionOf<Person>(request);
}
