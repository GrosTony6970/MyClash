'use client';

import { useSearchParams, useParams } from 'next/navigation';
import { WizardShell, type Step } from './_wizard/WizardShell';

/**
 * The draft the address names, if it is an id and not a path. Every step puts it in an API address,
 * and Cancel deletes there: `?id=../events/…` in a link would have them act on something else.
 */
function draftIdOf(asked: string | null): string | null {
  return asked && /^[\w-]+$/.test(asked) ? asked : null;
}

export default function NewTournamentPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const searchParams = useSearchParams();
  const draftId = draftIdOf(searchParams.get('id'));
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
