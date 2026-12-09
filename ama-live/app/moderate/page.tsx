import { SignIn } from '../sign-in';
import { signedIn } from '../staff-page';
import { Moderate } from './moderate';

export const dynamic = 'force-dynamic';

// The moderator's console: review incoming questions and choose the one on screen.
export default async function ModeratePage() {
  return (
    <main>
      <h1>Live AMA: moderator</h1>
      {(await signedIn()) ? <Moderate /> : <SignIn />}
    </main>
  );
}
