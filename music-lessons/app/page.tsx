import { teacherSignedIn } from '@/lib/current';

import { NewLesson, SignIn } from './home-forms';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const teacher = await teacherSignedIn();
  return (
    <main>
      <h1>Music lessons</h1>
      {teacher ? (
        <NewLesson />
      ) : (
        <>
          <p>Teachers sign in here. Students open the link their teacher sent.</p>
          <SignIn />
        </>
      )}
    </main>
  );
}
