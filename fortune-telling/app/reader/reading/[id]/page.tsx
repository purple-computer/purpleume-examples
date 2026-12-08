import { Reading } from '../../../reading';

// The reader's page for one reading. The server checks the reader's cookie
// on every request this page makes.
export default async function ReaderReading({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <h1>Reading</h1>
      <Reading readingId={id} role="reader" />
      <p className="footer">
        <a href="/reader">All readings</a>
      </p>
    </main>
  );
}
