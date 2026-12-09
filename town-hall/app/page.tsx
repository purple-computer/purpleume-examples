import { currentMember } from '@/lib/current';

import { Hall } from './hall';
import { SignIn } from './sign-in';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const member = await currentMember();
  return (
    <main>
      <h1>Town hall</h1>
      {member ? <Hall role={member.role} name={member.name} /> : <SignIn />}
    </main>
  );
}
