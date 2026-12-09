import { MemberSession } from './member-session';

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  return <MemberSession id={(await params).id} />;
}
