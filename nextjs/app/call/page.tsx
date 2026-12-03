import { redirect } from 'next/navigation';

import { getUser } from '@/lib/session';
import { Call } from './call';

export default async function CallPage() {
  if (!(await getUser())) redirect('/');
  return (
    <main>
      <h1>Call</h1>
      <Call />
    </main>
  );
}
