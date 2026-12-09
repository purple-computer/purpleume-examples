import type { GetServerSideProps } from 'next';
import Link from 'next/link';

import { history, type Call } from '@/lib/history';
import { getUser } from '@/lib/session';

type Props = { calls: Call[] };

export const getServerSideProps: GetServerSideProps<Props> = async ({ req }) => {
  if (!getUser(req)) return { redirect: { destination: '/', permanent: false } };
  // JSON round trip: getServerSideProps refuses undefined values.
  return { props: { calls: JSON.parse(JSON.stringify(history())) } };
};

const time = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '-');

export default function History({ calls }: Props) {
  return (
    <>
      <h1>Call history</h1>
      {calls.length === 0 ? (
        <p>No calls yet. They appear here when purpleUMe sends the room.started and room.finished webhooks.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Room</th>
              <th>Started</th>
              <th>Finished</th>
              <th>Minutes</th>
              <th>Most people</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => (
              <tr key={c.sid}>
                <td>{c.room}</td>
                <td>{time(c.startedAt)}</td>
                <td>{c.finishedAt ? time(c.finishedAt) : 'still running'}</td>
                <td>{c.durationSeconds === undefined ? '-' : Math.round(c.durationSeconds / 60)}</td>
                <td>{c.peakParticipants ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>
        <Link href="/">Back</Link>
      </p>
    </>
  );
}
