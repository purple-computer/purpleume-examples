import Link from 'next/link';

export default function Home() {
  return (
    <main>
      <h1>Sign-language relay</h1>
      <p>
        A coordinator sets up a call at <Link href="/host">/host</Link> and sends three links: to the Deaf participant, to the hearing participant and to
        the sign-language interpreter. The Deaf participant sees the interpreter pinned large.
      </p>
    </main>
  );
}
