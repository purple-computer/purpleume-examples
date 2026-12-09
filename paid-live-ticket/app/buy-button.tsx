'use client';

import { useState } from 'react';

export function BuyButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          const res = await fetch('/api/checkout', { method: 'POST' });
          const body = await res.json().catch(() => ({}));
          if (res.ok && body.url) return void (window.location.href = body.url);
          setError(body.error ?? `The server answered ${res.status}.`);
          setBusy(false);
        }}
      >
        Buy ticket
      </button>
    </>
  );
}
