import { ConfigError } from '@/lib/errors';
import { formatPrice, onSale } from '@/lib/event';
import { showEvent } from '@/lib/server';

import { BuyButton } from './buy-button';

// Read the settings on each request, not at build time.
export const dynamic = 'force-dynamic';

export default function EventPage() {
  let event;
  try {
    event = showEvent();
  } catch (err) {
    if (err instanceof ConfigError) return <main><p role="alert">{err.message}</p></main>;
    throw err;
  }
  const now = Date.now();
  return (
    <main>
      <h1>{event.title}</h1>
      <dl className="event">
        <dt>When</dt>
        <dd>{event.startsAt === null ? 'Now: the doors are open' : <time dateTime={new Date(event.startsAt).toISOString()}>{new Date(event.startsAt).toUTCString()}</time>}</dd>
        <dt>Ticket</dt>
        <dd>{formatPrice(event)}</dd>
      </dl>
      <p className="note">
        After paying you get a ticket link. Keep it private: the link is the ticket, and it plays on one device at a time.
      </p>
      {onSale(event, now) ? <BuyButton /> : <p>The show is over.</p>}
    </main>
  );
}
