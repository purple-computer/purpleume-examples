import Link from 'next/link';

import { currentInterviewer } from '@/lib/current';
import { list } from '@/lib/interviews';
import { kv } from '@/lib/kv';

import { NewInterview, SignIn, SignOut } from './home-forms';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const me = await currentInterviewer();
  if (!me) {
    return (
      <main>
        <h1>Video interviews</h1>
        <p>Interviewers sign in here. Candidates open the link they were sent.</p>
        <SignIn />
      </main>
    );
  }
  const interviews = await list(kv());
  return (
    <main>
      <h1>Video interviews</h1>
      <p className="controls">
        Signed in as {me.name} <SignOut />
      </p>
      <h2>Schedule an interview</h2>
      <NewInterview />
      <h2>Interviews</h2>
      <table>
        <tbody>
          {interviews.map((i) => (
            <tr key={i.id}>
              <td>{i.candidateName}</td>
              <td>{i.position}</td>
              <td>{i.finishedAt ? 'finished' : i.consentAt ? 'consent given' : 'scheduled'}</td>
              <td>
                <Link href={`/interview/${i.id}`}>Open</Link> · <Link href={`/interview/${i.id}/summary`}>Summary</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
