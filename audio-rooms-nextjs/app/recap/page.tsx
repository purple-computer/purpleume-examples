import Link from 'next/link';

import { recap, type PastTalk } from '@/lib/purpleume';

export const dynamic = 'force-dynamic';

// Past talks, built from the events purpleUMe keeps (room.finished and the
// host's participant.joined), so this app needs no database for them.
export default async function Recap() {
  let talks: PastTalk[] = [];
  let error = '';
  try {
    talks = await recap();
  } catch (err) {
    error = (err as Error).message;
  }
  return (
    <main>
      <p>
        <Link href="/">All talks</Link>
      </p>
      <h1>Talks of the last three days</h1>
      {error && <p role="alert">{error}</p>}
      {talks.length ? (
        <ul className="talks" id="recap">
          {talks.map((t) => (
            <li key={`${t.room}-${t.endedAt}`}>
              <b>{t.topic}</b>
              <br />
              <small>
                ended {new Date(t.endedAt).toISOString().replace('T', ' ').slice(0, 16)} UTC · {t.minutes ? `${t.minutes} min` : "under a minute"}
                {t.peak !== undefined && ` · up to ${t.peak} people`}
              </small>
            </li>
          ))}
        </ul>
      ) : (
        !error && <p id="recap">No talks ended in the last three days.</p>
      )}
    </main>
  );
}
