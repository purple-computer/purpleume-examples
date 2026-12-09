'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

async function post(path: string, body: unknown) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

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
        Teacher passcode <input id="passcode" name="passcode" type="password" required />
      </label>
      <button id="sign-in">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function NewLesson() {
  const [lesson, setLesson] = useState<{ teacherPage: string; studentLink: string } | null>(null);
  const [error, setError] = useState('');
  async function open() {
    try {
      setLesson(await post('/api/lessons', {}));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <section>
      <button id="new-lesson" onClick={open}>
        Open a lesson
      </button>
      {error && <p role="alert">{error}</p>}
      {lesson && (
        <>
          <p>Send this link to the student. It works for three hours.</p>
          <p className="link" id="student-link">
            {location.origin}
            {lesson.studentLink}
          </p>
          <p>
            <a id="teacher-page" href={lesson.teacherPage}>
              Go to the lesson
            </a>
          </p>
        </>
      )}
    </section>
  );
}
