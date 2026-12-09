import { HostCall } from './host-call';

export default async function HostCallPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main>
      <h1>Call</h1>
      <HostCall id={(await params).id} />
    </main>
  );
}
