'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** The owner's list: remove a member (and put them out of the call), or add one back. */
export function Members({ groupId, members, owner, users }: { groupId: string; members: string[]; owner: string; users: Record<string, string> }) {
  const router = useRouter();
  const [note, setNote] = useState('');

  async function change(userId: string, member: boolean) {
    const res = await fetch(`/api/rooms/${groupId}/members`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, member }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setNote(body.error ?? `The server answered ${res.status}.`);
    else setNote(member ? `${users[userId]} was added.` : `${users[userId]} was removed${body.removedFromCall ? ' and put out of the call' : ''}.`);
    router.refresh();
  }

  return (
    <>
      <h2>Members</h2>
      <ul>
        {Object.entries(users).map(([id, name]) => (
          <li key={id}>
            {name} {id === owner ? '(owner)' : members.includes(id) ? <button onClick={() => void change(id, false)}>Remove</button> : <button onClick={() => void change(id, true)}>Add</button>}
          </li>
        ))}
      </ul>
      <p role="status">{note}</p>
    </>
  );
}
