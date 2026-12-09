import { Guest } from './guest';

// The guest's page: the link holds the call's code, not a token.
export default async function GuestPage({ params }: { params: Promise<{ code: string }> }) {
  return (
    <main>
      <h1>Call</h1>
      <Guest code={(await params).code} />
    </main>
  );
}
