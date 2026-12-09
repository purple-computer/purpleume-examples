import { Join } from './join';

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  return <Join code={(await params).code} />;
}
