import { Reading } from '../../reading';

// The client's page for one reading. Stripe sends the client here after
// Checkout, but arriving here confirms nothing: the reading can start only
// when Stripe's webhook says the hold on the card is in place.
export default async function ClientReading({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <h1>Your reading</h1>
      <p className="note">Keep this page&apos;s address. It opens only in this browser.</p>
      <Reading readingId={id} role="client" />
      <p className="footer">
        <a href="/">Start page</a>
      </p>
    </main>
  );
}
