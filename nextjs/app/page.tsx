import { redirect } from 'next/navigation';

import { signInAs } from '@/lib/session';

async function join(formData: FormData) {
  'use server';
  const name = String(formData.get('name') ?? '').trim().slice(0, 40);
  if (!name) return;
  await signInAs(name);
  redirect('/call');
}

export default function Home() {
  return (
    <main>
      <h1>purpleUMe Next.js example</h1>
      <form action={join}>
        <label>
          Your name <input name="name" required maxLength={40} autoComplete="off" />
        </label>{' '}
        <button>Join the call</button>
      </form>
    </main>
  );
}
