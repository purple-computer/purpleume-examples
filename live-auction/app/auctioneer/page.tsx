import { currentPerson } from '@/lib/current';

import { Console } from './console';
import { SignIn } from './sign-in';

export const dynamic = 'force-dynamic';

export default async function AuctioneerPage() {
  const person = await currentPerson();
  return (
    <main>
      <h1>Live auction: auctioneer</h1>
      {person?.role === 'auctioneer' ? <Console /> : <SignIn />}
    </main>
  );
}
