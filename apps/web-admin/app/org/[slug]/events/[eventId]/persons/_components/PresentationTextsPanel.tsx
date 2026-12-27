'use client';

import { useState } from 'react';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import type { PresentationTextRow } from '@myclash/types/presentation';
import { Button } from '@myclash/ui';
import { errorOutcome, PageAlert } from '@/components/PageAlert';
import { PresentationTextDialog } from './PresentationTextDialog';
import { PresentationTextsTable } from './PresentationTextsTable';
import type { PresentationTexts } from './use-presentation-texts';

type Choice = { source: 'event'; text: string } | { source: 'hidden' } | { source: 'profile' };

/** One press at a time: `sending` closes the others, or a second one could land first. */
function useTextSave(apiUrl: string, onSaved: () => void) {
  const { t } = useI18n();
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  async function save(personId: string, choice: Choice): Promise<boolean> {
    setSending(true);
    setRefused(null);
    const path = `/api/v1/persons/${personId}/presentation-text`;
    const answer = await apiRequest(apiUrl, path, { method: 'PUT', body: choice });
    setSending(false);
    if (answer.ok) onSaved();
    else setRefused(failureMessage(answer, t, t('admin.orgPersons.bigScreen.saveError')));
    return answer.ok;
  }
  return { sending, refused, forget: () => setRefused(null), save };
}

function LostRead({ failure, onRetry }: { failure: ApiFailure; onRetry: () => void }) {
  const { t } = useI18n();
  const why = failureMessage(failure, t, t('admin.orgPersons.bigScreen.loadError'));
  return (
    <div className="flex flex-col items-start gap-2">
      <PageAlert outcome={why ? errorOutcome(why) : null} className="self-stretch" />
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('actions.retry')}
      </Button>
    </div>
  );
}

/**
 * The Fighters' short texts for the big screen, as the organiser sees and changes them (ruling 1825):
 * the text the TV will show, where it comes from, and what changes it for this Event alone.
 */
export function PresentationTextsPanel({
  apiUrl,
  texts: { rows, failure, reload },
  readOnly,
}: {
  apiUrl: string;
  texts: PresentationTexts;
  /** The Event is archived: the server refuses a change. */
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const { sending, refused, forget, save } = useTextSave(apiUrl, reload);
  const [changing, setChanging] = useState<PresentationTextRow | null>(null);
  const change = (row: PresentationTextRow | null) => {
    forget();
    setChanging(row);
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-sm text-foreground-secondary">
        {t('admin.orgPersons.bigScreen.intro')}
      </p>
      {failure && <LostRead failure={failure} onRetry={reload} />}
      {/* A refusal of the window's save is said in the window. */}
      <PageAlert outcome={refused && !changing ? errorOutcome(refused) : null} />
      <PresentationTextsTable
        rows={rows ?? []}
        closed={readOnly || sending}
        closedReason={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
        onChange={change}
        onChoose={(row, source) => void save(row.personId, { source })}
      />
      {changing && (
        <PresentationTextDialog
          row={changing}
          busy={sending}
          refused={refused}
          onCancel={() => change(null)}
          onSave={(text) =>
            void save(changing.personId, { source: 'event', text }).then(
              (saved) => saved && setChanging(null),
            )
          }
        />
      )}
    </div>
  );
}
