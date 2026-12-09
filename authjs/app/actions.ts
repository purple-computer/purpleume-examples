'use server';

// Sign-in and sign-out as Server Actions, the Auth.js v5 way.
import { AuthError } from 'next-auth';
import { redirect } from 'next/navigation';

import { signIn, signOut } from '@/auth';

/** Where to go after signing in: a path of this app only. */
function back(formData: FormData): string {
  const to = String(formData.get('redirectTo') ?? '/');
  return to.startsWith('/') && !to.startsWith('//') ? to : '/';
}

export async function signInDemo(formData: FormData) {
  const redirectTo = back(formData);
  try {
    await signIn('credentials', { email: formData.get('email'), password: formData.get('password'), redirectTo });
  } catch (err) {
    // A wrong password is an AuthError; the redirect after success is not.
    if (err instanceof AuthError) redirect(`${redirectTo}${redirectTo.includes('?') ? '&' : '?'}error=signin`);
    throw err;
  }
}

export async function signInGitHub(formData: FormData) {
  await signIn('github', { redirectTo: back(formData) });
}

export async function signOutAll() {
  await signOut({ redirectTo: '/' });
}
