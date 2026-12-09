'use client';

// The pricing page: sign in, subscribe with Stripe Checkout, manage the
// subscription in the customer portal, and go to the live room.
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { fetchJson } from './fetch-json';

type Me = { email: string; status: string | null; plan: 'member' | 'speaker' | null; access: boolean; canManage: boolean };

export default function Home() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [returned, setReturned] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setMe(await fetchJson<Me>('/api/me'));
    } catch (err) {
      if ((err as { status?: number }).status === 401) setMe(null);
      else setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Back from Checkout: access opens when Stripe's webhook arrives, usually
    // within seconds. Ask again for two minutes at most.
    if (!new URLSearchParams(location.search).has('checkout')) return;
    setReturned(true);
    const until = Date.now() + 120_000;
    const timer = setInterval(() => (Date.now() > until ? clearInterval(timer) : void refresh()), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const go = (path: string, body: unknown) => async () => {
    try {
      location.href = (await fetchJson<{ url: string }>(path, { body })).url;
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (me === undefined) return <main>Loading...</main>;
  if (me === null) return <SignIn onDone={refresh} />;
  return (
    <main>
      <h1>Members live</h1>
      <p>
        Signed in as <strong>{me.email}</strong>.{' '}
        <button onClick={async () => (await fetchJson('/api/session', { method: 'DELETE' }), setMe(null))}>Sign out</button>
      </p>
      {me.access ? (
        <>
          <p id="access" className="notice">
            Your {me.plan} subscription is {me.status}.
          </p>
          <p className="controls">
            <Link id="go-live" href="/live">
              Go to the live room
            </Link>
          </p>
        </>
      ) : (
        <>
          {returned && <p className="notice">Thank you. Access opens as soon as Stripe confirms the subscription.</p>}
          {me.status && <p className="warn">Your subscription is {me.status}.</p>}
          <div className="plans">
            <section>
              <h2>Member</h2>
              <p>Watch every live session and raise your hand in the chat.</p>
              <button onClick={go('/api/checkout', { plan: 'member' })}>Subscribe</button>
            </section>
            <section>
              <h2>Speaker</h2>
              <p>Everything in Member, and your camera and microphone in the room.</p>
              <button onClick={go('/api/checkout', { plan: 'speaker' })}>Subscribe</button>
            </section>
          </div>
        </>
      )}
      {me.canManage && <button onClick={go('/api/portal', {})}>Manage billing</button>}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await fetchJson('/api/session', { body: { email } });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <main>
      <h1>Members live</h1>
      <p>Live sessions every week, for subscribers.</p>
      <form onSubmit={submit}>
        <label>
          Email
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
