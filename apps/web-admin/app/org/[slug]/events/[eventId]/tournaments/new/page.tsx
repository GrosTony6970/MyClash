'use client';

import { useSearchParams, useParams } from 'next/navigation';
import { WizardShell, type Step } from './_wizard/WizardShell';

export default function NewTournamentPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const searchParams = useSearchParams();
  const draftId = searchParams.get('id');
  const stepParam = searchParams.get('step');
  // With no draft there is only step 1 to open, whatever the address says.
  const asked = draftId && stepParam ? parseInt(stepParam, 10) || 1 : 1;
  const step = Math.min(3, Math.max(1, asked)) as Step;

  return (
    <WizardShell
      slug={params.slug}
      eventId={params.eventId}
      initialTournamentId={draftId}
      initialStep={step}
    />
  );
}
