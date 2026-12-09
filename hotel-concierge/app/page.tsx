import Link from 'next/link';

// The app's front page. Guests never see it: they arrive at /g/<code> from
// the QR code on the card in their room.
export default function Home() {
  return (
    <main>
      <h1>Concierge</h1>
      <p>
        Guests scan the QR code on the card in their room and reach the concierge from the phone browser. The concierge answers at the <Link href="/desk">desk</Link>, where the cards are made.
      </p>
    </main>
  );
}
