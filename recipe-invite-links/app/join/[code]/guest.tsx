'use client';

import { useMemo, useState, type FormEvent } from 'react';

import { Call } from '../../call';

interface Joined {
  name: string;
  seat: string;
  first: string | undefined;
}

export function GuestJoin({ code, watchOnly }: { code: string; watchOnly: boolean }) {
  const [joined, setJoined] = useState<Joined | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function ask(body: object): Promise<{ token: string; seat: string }> {
    const res = await fetch('/api/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
    return data;
  }

  // The first token once, then a new one for the same seat on each reconnect:
  // the server checks the link again every time.
  const getToken = useMemo(() => {
    if (!joined) return null;
    let first = joined.first;
    return async () => {
      if (first) {
        const t = first;
        first = undefined;
        return t;
      }
      return (await ask({ name: joined.name, seat: joined.seat })).token;
    };
  }, [joined]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name'));
    setBusy(true);
    setNote('');
    try {
      const r = await ask({ name });
      setJoined({ name, seat: r.seat, first: r.token });
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (joined && getToken) {
    return (
      <Call
        getToken={getToken}
        publish={!watchOnly}
        onEnded={(text) => {
          setJoined(null);
          setNote(text);
        }}
      />
    );
  }
  return (
    <>
      <p>{watchOnly ? 'You can watch and listen; your camera and microphone stay off.' : 'You join with your camera and microphone.'}</p>
      <form onSubmit={submit}>
        <label>
          Your name <input name="name" required maxLength={40} />
        </label>
        <button disabled={busy}>Join</button>
      </form>
      {note && <p role="status">{note}</p>}
    </>
  );
}
