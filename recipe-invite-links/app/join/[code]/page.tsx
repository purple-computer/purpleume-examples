import { byCode, closedReason } from '@/lib/invites';
import { kv } from '@/lib/kv';

import { GuestJoin } from './guest';

export const dynamic = 'force-dynamic';

// The guest's landing page: the meeting's title, then a name, then the call.
// Nothing connects before the guest presses Join.
export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const invite = await byCode(kv(), code);
  if (!invite) {
    return (
      <main>
        <h1>This link is not valid</h1>
        <p>Ask the person who sent it for a new one.</p>
      </main>
    );
  }
  const closed = closedReason(invite);
  return (
    <main>
      <h1>{invite.title}</h1>
      {closed ? <p>{closed === 'revoked' ? 'This link was revoked.' : 'This link has expired.'}</p> : <GuestJoin code={code} watchOnly={invite.kind === 'watch'} />}
    </main>
  );
}
