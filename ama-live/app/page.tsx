import { Viewer } from './viewer';

// The viewers' page: the guest's video, the question being answered, the
// approved questions by votes, and a box to ask.
export default function Home() {
  return (
    <main>
      <h1>Live AMA</h1>
      <Viewer />
    </main>
  );
}
