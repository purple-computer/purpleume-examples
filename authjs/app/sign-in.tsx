import { signInDemo, signInGitHub } from './actions';

// The sign-in forms: the demo users of the Credentials provider, and GitHub
// when it is configured. Server Actions: no client JavaScript needed.
export function SignIn({ redirectTo, failed }: { redirectTo: string; failed: boolean }) {
  return (
    <section>
      <h2>Sign in</h2>
      <form action={signInDemo}>
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <label>
          E-mail <input id="email" name="email" type="email" defaultValue="ada@example.com" required />
        </label>
        <label>
          Password <input id="password" name="password" type="password" required />
        </label>
        <button id="sign-in">Sign in</button>
      </form>
      <p>
        <small>Demo users: ada@example.com, bob@example.com and cyd@example.com, with the password in DEMO_PASSCODE.</small>
      </p>
      {failed && (
        <p role="alert" id="signin-error">
          Wrong e-mail or password.
        </p>
      )}
      {process.env.AUTH_GITHUB_ID && (
        <form action={signInGitHub}>
          <input type="hidden" name="redirectTo" value={redirectTo} />
          <button>Sign in with GitHub</button>
        </form>
      )}
    </section>
  );
}
