import Link from 'next/link';

export default function Home() {
  return (
    <main>
      <h1>Online clinic</h1>
      <p>
        Clinicians sign in at <Link href="/clinic">/clinic</Link>, create a visit and send its link to the patient. The patient checks the camera and the
        connection, then waits until the clinician presses <strong>Admit</strong>.
      </p>
    </main>
  );
}
