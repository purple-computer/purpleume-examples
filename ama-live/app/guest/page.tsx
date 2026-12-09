import { SignIn } from '../sign-in';
import { signedIn } from '../staff-page';
import { GuestView } from './guest-view';

export const dynamic = 'force-dynamic';

// The guest's page: the question being answered in large type, and the self view.
export default async function GuestPage() {
  return (
    <main>
      <h1>Live AMA: guest</h1>
      {(await signedIn()) ? <GuestView /> : <SignIn />}
    </main>
  );
}
