import { Patient } from './patient';

export default async function VisitPage({ params }: { params: Promise<{ id: string }> }) {
  return <Patient id={(await params).id} />;
}
