import { HostSession } from './host-session';

export default async function HostSessionPage({ params }: { params: Promise<{ id: string }> }) {
  return <HostSession id={(await params).id} />;
}
