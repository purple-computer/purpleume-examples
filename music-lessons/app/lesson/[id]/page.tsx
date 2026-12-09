import { notFound } from 'next/navigation';

import { teacherSignedIn } from '@/lib/current';
import { ID_RE } from '@/lib/lessons';

import { LessonRoom } from './lesson-room';

export const dynamic = 'force-dynamic';

// The same page for both: the signed-in teacher joins as the teacher, anyone
// else needs the key at the end of the student's link.
export default async function LessonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_RE.test(id)) notFound();
  return (
    <main>
      <h1>Music lesson</h1>
      <LessonRoom id={id} role={(await teacherSignedIn()) ? 'teacher' : 'student'} />
    </main>
  );
}
