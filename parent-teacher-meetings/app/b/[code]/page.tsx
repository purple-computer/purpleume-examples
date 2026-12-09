import { Parent } from './parent';

export default async function BookingPage({ params }: { params: Promise<{ code: string }> }) {
  return <Parent code={(await params).code} />;
}
