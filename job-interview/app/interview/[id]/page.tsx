import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { currentInterviewer } from '@/lib/current';
import { CRITERIA, getInterview } from '@/lib/interviews';
import { kv } from '@/lib/kv';
import { recorderConfigured } from '@/lib/recorder';

import { InterviewerRoom } from './interviewer-room';

export const dynamic = 'force-dynamic';

export default async function InterviewPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await currentInterviewer();
  if (!me) redirect('/');
  const interview = await getInterview(kv(), (await params).id);
  if (!interview) notFound();
  return (
    <main>
      <h1>
        {interview.candidateName}: {interview.position}
      </h1>
      <p>
        <Link href="/">All interviews</Link> · <Link href={`/interview/${interview.id}/summary`}>Summary</Link>
      </p>
      <InterviewerRoom
        id={interview.id}
        me={me}
        criteria={[...CRITERIA]}
        initialCard={interview.scorecards[me.id] ?? null}
        recorderReady={recorderConfigured()}
      />
    </main>
  );
}
