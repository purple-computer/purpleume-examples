import { ClinicianVisit } from './clinician-visit';

export default async function ClinicianVisitPage({ params }: { params: Promise<{ id: string }> }) {
  return <ClinicianVisit id={(await params).id} />;
}
