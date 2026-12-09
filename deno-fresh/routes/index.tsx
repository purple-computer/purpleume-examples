// The sign-in page: a plain form, rendered on the server, no JavaScript.
import { define } from '../utils.ts';

export default define.page(function Home(ctx) {
  const room = ctx.url.searchParams.get('room') ?? 'lobby';
  const error = ctx.url.searchParams.get('error');
  return (
    <main>
      <h1>Video call with Deno Fresh</h1>
      {error && <p class='error' role='alert'>{error}</p>}
      <form method='post' action='/session'>
        <label>
          Your name <input name='name' required maxLength={64} autoComplete='nickname' />
        </label>
        <label>
          Room <input name='room' required value={room} pattern='[A-Za-z0-9_.:\-]{1,128}' />
        </label>
        <label>
          Passcode <input name='passcode' type='password' required autoComplete='current-password' />
        </label>
        <button type='submit'>Join</button>
      </form>
    </main>
  );
});
