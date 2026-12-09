'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

// The visitor's front door: the ticket code from the booking email.
export default function Ticket() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Live museum tour</h1>
      <p>Walk the galleries with our guide from wherever you are. Enter the ticket code from your booking.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/tickets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name }) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) return setNote(data.error ?? `The server answered ${res.status}.`);
          router.push(`/tour?id=${data.tour}`);
        }}
      >
        <label>
          Ticket code <input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCDE-FGHJK" required />
        </label>
        <label>
          Your name, shown to the guide <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>
        <button id="enter">Go to the tour</button>
        {note && <p role="alert">{note}</p>}
      </form>
      <p className="muted">
        Staff: <Link href="/guide">guide sign-in</Link>
      </p>
    </main>
  );
}
