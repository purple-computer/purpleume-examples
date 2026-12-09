import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { currentInterviewer } from '@/lib/current';
import { CRITERIA, getInterview, summary } from '@/lib/interviews';
import { kv } from '@/lib/kv';

export const dynamic = 'force-dynamic';

// Every interviewer's scores and notes, and the recording. Panel members only.
export default async function SummaryPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await currentInterviewer())) redirect('/');
  const interview = await getInterview(kv(), (await params).id);
  if (!interview) notFound();
  const totals = summary(interview);
  const cards = Object.values(interview.scorecards);
  return (
    <main>
      <h1>Summary: {interview.candidateName}</h1>
      <p>
        {interview.position} · {interview.finishedAt ? `finished ${new Date(interview.finishedAt).toUTCString()}` : 'not finished'} · <Link href="/">All interviews</Link>
      </p>
      <table id="summary">
        <thead>
          <tr>
            <th>Criterion</th>
            <th>Average</th>
            {cards.map((c, i) => (
              <th key={i}>{c.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CRITERIA.map((c) => (
            <tr key={c}>
              <td>{c}</td>
              <td>{totals[c].average ?? '-'}</td>
              {cards.map((card, i) => (
                <td key={i}>{card.scores[c] ?? '-'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Notes</h2>
      {cards.map((c, i) => (
        <section key={i}>
          <h3>{c.name}</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{c.notes || '-'}</p>
        </section>
      ))}
      <h2>Recording</h2>
      <p id="recording">
        {interview.consentAt ? `Consent given ${new Date(interview.consentAt).toUTCString()}.` : 'No consent.'} State: {interview.recording.state}.
        {interview.recording.error ? ` ${interview.recording.error}` : ''}
      </p>
      <ul>
        {interview.recording.files.map((f) => (
          <li key={f}>
            <code>{f}</code> (in <code>recordings/{interview.room}/</code> on the recorder)
          </li>
        ))}
      </ul>
    </main>
  );
}
