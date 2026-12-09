import Link from 'next/link';
import { cookies } from 'next/headers';

import { liveTalks, type LiveTalk } from '@/lib/purpleume';
import { HOST_COOKIE, isHostValue } from '@/lib/session';

import { SignIn, StartTalk } from './home-forms';

export const dynamic = 'force-dynamic';

// A Server Component: the list of live talks comes from the REST API on
// every request, with the host's topic and the people on the stage.
export default async function Home() {
  const isHost = isHostValue((await cookies()).get(HOST_COOKIE)?.value);
  let talks: LiveTalk[] = [];
  let error = '';
  try {
    talks = await liveTalks();
  } catch (err) {
    error = (err as Error).message;
  }
  return (
    <main>
      <h1>Audio rooms</h1>
      <section className="panel">
        <h2>Live now</h2>
        {error && <p role="alert">{error}</p>}
        {talks.length ? (
          <ul className="talks" id="live">
            {talks.map((t) => (
              <li key={t.id}>
                <Link href={`/talk/${t.id}`}>{t.topic}</Link>
                <br />
                <small>
                  On stage: {t.speakers.join(', ') || 'nobody yet'} · {t.listeners} listening
                </small>
              </li>
            ))}
          </ul>
        ) : (
          !error && <p id="live">No live talks right now.</p>
        )}
      </section>
      <section className="panel">{isHost ? <StartTalk /> : <SignIn />}</section>
      <p>
        <Link href="/recap">Talks of the last few days</Link>
      </p>
    </main>
  );
}
