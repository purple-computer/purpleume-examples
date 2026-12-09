import { Show } from './show';

// The audience's page: watch the show, call in, go on air when the host says so.
export default function Home() {
  return (
    <main>
      <h1>Call-in show</h1>
      <Show />
    </main>
  );
}
