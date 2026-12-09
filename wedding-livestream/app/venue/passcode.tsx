'use client';

import { useState } from 'react';

/** The venue passcode form, shared by the venue camera and the keepsake page. */
export function Passcode({ onSignedIn }: { onSignedIn: () => void }) {
  const [error, setError] = useState('');
  async function signIn(form: FormData) {
    setError('');
    const res = await fetch('/api/venue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: form.get('passcode') }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? `The server answered ${res.status}.`);
    onSignedIn();
  }
  return (
    <form action={signIn} className="form">
      <label>
        Venue passcode <input id="passcode" name="passcode" type="password" required />
      </label>
      <button id="signin">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
