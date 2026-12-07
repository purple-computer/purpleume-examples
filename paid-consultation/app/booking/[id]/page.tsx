import { Consultation } from '../../consultation';

// The client's page for one booking. Stripe sends the client here after the
// payment, but arriving here confirms nothing: the booking becomes paid only
// when Stripe's webhook says so.
export default async function ClientBooking({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <h1>Your consultation</h1>
      <p className="note">Keep this page&apos;s address. It opens only in this browser.</p>
      <Consultation bookingId={id} role="client" />
      <p className="footer">
        <a href="/">All times</a>
      </p>
    </main>
  );
}
