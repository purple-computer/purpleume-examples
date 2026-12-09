// Auth.js (NextAuth v5). The Credentials provider signs in the demo users of
// lib/users.ts; GitHub is added when AUTH_GITHUB_ID is set. Sessions are JWTs
// in an encrypted cookie: no database is needed for the sign-in itself.
import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import GitHub from 'next-auth/providers/github';

import { authorizeDemo } from '@/lib/users';

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Credentials({
      name: 'Demo account',
      credentials: { email: { label: 'E-mail', type: 'email' }, password: { label: 'Password', type: 'password' } },
      authorize: async (credentials) => authorizeDemo(credentials),
    }),
    ...(process.env.AUTH_GITHUB_ID ? [GitHub] : []),
  ],
  session: { strategy: 'jwt', maxAge: 8 * 3600 },
  callbacks: {
    // Put the user's id on session.user, so server code has a stable identity.
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
});
