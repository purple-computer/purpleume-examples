'use client';

import { useState, type FormEvent } from 'react';

import { Call } from '../../call';

export function Guest({ code }: { code: string }) {
  const [name, setName] = useState('');
  const [ended, setEnded] = useState('');
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setName(String(new FormData(e.currentTarget).get('name') ?? '').trim());
  }
  if (ended) return <p role="status">{ended}</p>;
  if (!name) {
    return (
      <form onSubmit={submit}>
        <label>
          Your name
          <input name="name" maxLength={30} required />
        </label>
        <button>Join the call</button>
      </form>
    );
  }
  return <Call access={{ code }} name={name} onEnded={setEnded} />;
}
