import { Consultation } from '../../../consultation';

// The consultant's page for one booking.
export default async function ConsultantBooking({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <h1>Consultation</h1>
      <Consultation bookingId={id} role="consultant" />
      <p className="footer">
        <a href="/consultant">All slots</a>
      </p>
    </main>
  );
}
