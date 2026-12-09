'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { post } from './post';

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/session', { passcode: new FormData(e.currentTarget).get('passcode') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Instructor passcode <input id="passcode" name="passcode" type="password" required />
      </label>
      <button id="sign-in">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function NewClass() {
  const [made, setMade] = useState<{ instructorPage: string; studentLink: string } | null>(null);
  const [error, setError] = useState('');
  async function open() {
    try {
      setMade(await post('/api/classes', {}));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <section>
      <button id="new-class" onClick={open}>
        Open a class
      </button>
      {error && <p role="alert">{error}</p>}
      {made && (
        <>
          <p>Send this link to the students. It works for four hours.</p>
          <p className="link" id="student-link">
            {location.origin}
            {made.studentLink}
          </p>
          <p>
            <a id="instructor-page" href={made.instructorPage}>
              Go to the class
            </a>
          </p>
        </>
      )}
    </section>
  );
}
