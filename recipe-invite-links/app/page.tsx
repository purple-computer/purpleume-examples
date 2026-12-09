import Link from 'next/link';

import { currentHost } from '@/lib/current-host';
import { closedReason, guests, recent } from '@/lib/invites';
import { kv } from '@/lib/kv';

import { CreateInvite, HostSignIn, Revoke } from './host-forms';

export const dynamic = 'force-dynamic';

// The host's page: create links, see who used them, revoke them.
export default async function Home() {
  if (!(await currentHost())) {
    return (
      <main>
        <h1>Invite links</h1>
        <p>Hosts create a link per meeting; guests open it, type a name and join, without an account.</p>
        <HostSignIn />
      </main>
    );
  }
  const store = kv();
  const invites = await recent(store);
  const counts = await Promise.all(invites.map((i) => guests(store, i)));
  return (
    <main>
      <h1>Invite links</h1>
      <CreateInvite />
      <table className="invites">
        <thead>
          <tr>
            <th>Meeting</th>
            <th>Link</th>
            <th>Guests</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {invites.map((i, n) => {
            const closed = closedReason(i);
            return (
              <tr key={i.id} data-invite={i.id}>
                <td>
                  {i.title} ({i.kind === 'watch' ? 'watch only' : 'speakers'})
                </td>
                <td className="link">/join/{i.code}</td>
                <td>
                  {Math.min(counts[n], i.maxGuests)} of {i.maxGuests}
                </td>
                <td>{closed ?? `open until ${new Date(i.expiresAt).toLocaleString()}`}</td>
                <td>
                  <Link href={`/host/${i.id}`}>Join as host</Link> {!i.revoked && <Revoke id={i.id} />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </main>
  );
}
