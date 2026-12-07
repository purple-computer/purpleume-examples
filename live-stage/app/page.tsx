import { Watch } from './watch';

export default function Home() {
  return (
    <main>
      <h1>Live stage</h1>
      <p className="note">Watch the broadcast. Raise your hand and the host can bring you on stage, on camera.</p>
      <Watch />
    </main>
  );
}
