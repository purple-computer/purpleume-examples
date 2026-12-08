'use client';

import { useEffect, useState } from 'react';

import { api } from './api';
import { Incidents } from './incidents';
import { Rooms } from './rooms';
import { Settings } from './settings';

type Tab = 'incidents' | 'rooms' | 'settings';

export default function Console() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('incidents');
  // Set from an incident: open that room on the Rooms tab.
  const [room, setRoom] = useState<{ name: string; region?: string } | null>(null);

  useEffect(() => {
    void api<{ signedIn: boolean }>('/api/session').then((a) => (a.ok ? setSignedIn(a.body.signedIn) : setError(a.error)));
  }, []);

  async function signOut(): Promise<void> {
    await api('/api/session', { method: 'DELETE' });
    setSignedIn(false);
  }

  if (error) return <main><p role="alert">{error}</p></main>;
  if (signedIn === null) return <main><p>Loading...</p></main>;
  if (!signedIn) return <main><h1>Moderation console</h1><SignIn onDone={() => setSignedIn(true)} /></main>;

  return (
    <main>
      <h1>Moderation console</h1>
      <nav>
        {(['incidents', 'rooms', 'settings'] as const).map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button onClick={() => void signOut()}>Sign out</button>
      </nav>
      {tab === 'incidents' && (
        <Incidents
          onOpenRoom={(name, region) => {
            setRoom({ name, region });
            setTab('rooms');
          }}
        />
      )}
      {tab === 'rooms' && <Rooms selected={room} onSelect={setRoom} />}
      {tab === 'settings' && <Settings />}
    </main>
  );
}

// A mock sign-in with one passcode (ADMIN_PASSCODE). Use your real sign-in
// and a moderator role instead.
function SignIn({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const a = await api('/api/session', { method: 'POST', body: JSON.stringify({ passcode }) });
        if (a.ok) onDone();
        else setError(a.error);
      }}
    >
      <label>
        Passcode <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} autoComplete="current-password" />
      </label>{' '}
      <button>Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
