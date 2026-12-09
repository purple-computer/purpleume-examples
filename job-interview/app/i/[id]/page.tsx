import { CandidateRoom } from './candidate-room';

// The candidate's page. The key of the link is after # and never reaches the
// server with the page; the browser sends it with the token request.
export default async function CandidatePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main>
      <h1>Your video interview</h1>
      <CandidateRoom id={(await params).id} />
    </main>
  );
}
