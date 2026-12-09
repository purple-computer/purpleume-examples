'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Stands in for your staff sign-in. */
export function SignIn() {
  const router = useRouter();
  const [passcode, setPasscode] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/auctioneer/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
        if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
        router.refresh();
      }}
    >
      <label>
        Auctioneer passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
      </label>
      <button id="sign-in">Sign in</button>
      {note && <p role="alert">{note}</p>}
    </form>
  );
}
