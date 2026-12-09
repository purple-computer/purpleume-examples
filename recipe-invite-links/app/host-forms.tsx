'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `The server answered ${res.status}.`);
  return data;
}

export function HostSignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/host', { passcode: new FormData(e.currentTarget).get('passcode') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Host passcode <input name="passcode" type="password" required />
      </label>
      <button>Sign in</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function CreateInvite() {
  const router = useRouter();
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError('');
    try {
      const r = await post('/api/invites', { title: f.get('title'), hours: Number(f.get('hours')), maxGuests: Number(f.get('maxGuests')), kind: f.get('kind') });
      setLink(String(r.link));
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <>
      <form onSubmit={submit}>
        <label>
          Meeting title <input name="title" required maxLength={80} defaultValue="Weekly review" />
        </label>
        <label>
          Valid for (hours) <input name="hours" type="number" min={1} max={168} defaultValue={24} />
        </label>
        <label>
          Guests at most <input name="maxGuests" type="number" min={1} max={9} defaultValue={5} />
        </label>
        <label>
          Guests may
          <select name="kind" defaultValue="speaker">
            <option value="speaker">speak (camera and microphone)</option>
            <option value="watch">watch only</option>
          </select>
        </label>
        <button>Create link</button>
      </form>
      {link && (
        <p>
          New link: <span className="link" data-testid="new-link">{link}</span>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Revoke({ id }: { id: string }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  return (
    <>
      <button
        onClick={async () => {
          try {
            const r = await post(`/api/invites/${id}/revoke`);
            setNote(`Revoked; ${(r.removed as string[]).length} guest(s) removed from the call.`);
          } catch (err) {
            setNote((err as Error).message);
          }
          router.refresh();
        }}
      >
        Revoke
      </button>
      {note && <span role="status"> {note}</span>}
    </>
  );
}
