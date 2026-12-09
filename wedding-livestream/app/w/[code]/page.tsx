import { Invitation } from './invitation';

// /w/<code>: the link printed on each household's invitation.
export default async function InvitationPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <Invitation code={code} />;
}
