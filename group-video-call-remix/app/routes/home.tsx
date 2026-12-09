// Creates a meeting link. In your app this is a button for signed-in users;
// here the host passcode stands in for the sign-in.
import { Form, data, useNavigation } from 'react-router';

import { hostPasscodeMatches } from '../lib/config.server';
import { newMeetingId } from '../lib/meetings.server';
import type { Route } from './+types/home';

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  if (!hostPasscodeMatches(form.get('passcode'))) return data({ error: 'Wrong passcode.' }, { status: 403 });
  return { path: `/m/${newMeetingId()}` };
}

export default function Home({ actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== 'idle';
  const path = actionData && 'path' in actionData ? actionData.path : undefined;
  return (
    <main>
      <h1>Meetings</h1>
      {path ? (
        <section aria-label="Your meeting">
          <p>Send this link to the people you want in the meeting:</p>
          <p>
            <a id="meeting-link" href={path}>
              {typeof window === 'undefined' ? path : new URL(path, window.location.href).href}
            </a>
          </p>
          <p>
            <a className="button" href={path}>
              Open the meeting
            </a>
          </p>
        </section>
      ) : (
        <Form method="post" aria-label="New meeting">
          <label>
            Host passcode <input id="passcode" name="passcode" type="password" required />
          </label>{' '}
          <button id="create" disabled={busy}>
            New meeting
          </button>
        </Form>
      )}
      {actionData && 'error' in actionData && <p role="alert">{actionData.error}</p>}
    </main>
  );
}
