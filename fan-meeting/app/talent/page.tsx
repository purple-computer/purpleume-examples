import { cookies } from 'next/headers';

import { HOST_COOKIE, isHostValue } from '@/lib/host';

import { Console, SignIn } from './console';

export const dynamic = 'force-dynamic';

// The talent's page: stay in the room, and the staff controls under it.
export default async function TalentPage() {
  const signedIn = isHostValue((await cookies()).get(HOST_COOKIE)?.value);
  return (
    <main>
      <h1>Meet and greet: talent</h1>
      {signedIn ? <Console /> : <SignIn />}
    </main>
  );
}
