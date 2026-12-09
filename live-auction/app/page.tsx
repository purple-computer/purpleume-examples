import Link from 'next/link';

import { currentPerson } from '@/lib/current';

import { Bidder } from './bidder';
import { Register } from './register';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const person = await currentPerson();
  return (
    <main>
      <h1>Live auction</h1>
      {person?.role === 'bidder' ? (
        <Bidder name={person.name} identity={person.identity} />
      ) : person?.role === 'auctioneer' ? (
        <p>
          You are signed in as the auctioneer. <Link href="/auctioneer">Open the auctioneer&apos;s page</Link>
        </p>
      ) : (
        <>
          <Register />
          <p className="muted">
            Running the auction? <Link href="/auctioneer">Auctioneer sign-in</Link>
          </p>
        </>
      )}
    </main>
  );
}
