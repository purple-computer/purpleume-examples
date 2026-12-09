// POST /api/host/sign-out
import { noContent, signOutHeader } from '../_lib.js';

export async function POST() {
  return noContent({ 'set-cookie': signOutHeader });
}
