import { instructorSignedIn } from '@/lib/current';

import { NewClass, SignIn } from './home-forms';

export const dynamic = 'force-dynamic';

export default async function Home() {
  return (
    <main>
      <h1>Cooking class</h1>
      {(await instructorSignedIn()) ? (
        <NewClass />
      ) : (
        <>
          <p>Instructors sign in here. Students open the class link they were sent.</p>
          <SignIn />
        </>
      )}
    </main>
  );
}
