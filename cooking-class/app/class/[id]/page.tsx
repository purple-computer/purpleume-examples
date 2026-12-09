import { notFound } from 'next/navigation';

import { ID_RE } from '@/lib/classes';
import { instructorSignedIn, studentName } from '@/lib/current';

import { Instructor } from './instructor';
import { Student } from './student';

export const dynamic = 'force-dynamic';

// One address for both: the signed-in instructor gets the console, anyone
// else needs the key at the end of the class link.
export default async function ClassPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_RE.test(id)) notFound();
  return (
    <main>
      <h1>Cooking class</h1>
      {(await instructorSignedIn()) ? <Instructor id={id} /> : <Student id={id} name={await studentName(id)} />}
    </main>
  );
}
