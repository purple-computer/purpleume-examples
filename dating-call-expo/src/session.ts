// One server client for the whole app: the sign-in page fills in the session,
// the phone page uses it. In memory only, like a real app's session before you
// add your own storage.
import { DatingServer } from './api';
import { SERVER_URL } from './config';

export const server = new DatingServer(SERVER_URL);
