'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

async function post(path: string, body: unknown, method = 'POST') {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await post('/api/session', { name: form.get('name'), passcode: form.get('passcode') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Your name <input id="iv-name" name="name" required maxLength={60} />
      </label>
      <label>
        Interviewer passcode <input id="iv-passcode" name="passcode" type="password" required />
      </label>
      <button id="sign-in">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function SignOut() {
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        await post('/api/session', {}, 'DELETE');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

export function NewInterview() {
  const router = useRouter();
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const r = await post('/api/interviews', { candidateName: form.get('candidateName'), position: form.get('position') });
      setLink(`${location.origin}${r.candidateLink}`);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <>
      <form onSubmit={submit}>
        <label>
          Candidate <input id="candidate-name" name="candidateName" required maxLength={80} />
        </label>
        <label>
          Position <input id="position" name="position" required maxLength={80} />
        </label>
        <button id="schedule">Schedule</button>
      </form>
      {link && (
        <p>
          Send this link to the candidate: <input id="candidate-link" className="wide" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
