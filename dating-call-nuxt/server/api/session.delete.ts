import { signOut } from '../lib/session';

// DELETE /api/session: sign out.
export default defineCallHandler(async (event) => {
  signOut(event);
  setResponseStatus(event, 204);
  return null;
});
