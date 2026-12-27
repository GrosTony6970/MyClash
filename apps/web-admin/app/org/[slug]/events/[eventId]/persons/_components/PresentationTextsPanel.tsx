'use client';

import { useState } from 'react';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import type { PresentationTextRow } from '@myclash/types/presentation';
import { Button, useToast } from '@myclash/ui';
import { errorOutcome, PageAlert } from '@/components/PageAlert';
import { PresentationTextDialog } from './PresentationTextDialog';
import { PresentationTextsTable } from './PresentationTextsTable';
import type { PresentationTexts } from './use-presentation-texts';

type Choice = { source: 'event'; text: string } | { source: 'hidden' } | { source: 'profile' };

/** One literal key per press: what was done, said politely once the server took it. */
const DONE_WORD: Record<Choice['source'], string> = {
  event: 'admin.orgPersons.bigScreen.doneChange',
  hidden: 'admin.orgPersons.bigScreen.doneHide',
  profile: 'admin.orgPersons.bigScreen.doneProfile',
};

/** One press at a time: `sending` closes the others, or a second one could land first. */
function useTextSave(apiUrl: string, onSaved: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [sending, setSending] = useState(false);
  // The row of the last press in the table: the focus goes back to it. The window gives its own back.
  const [pressed, setPressed] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  async function save({ personId, name }: PresentationTextRow, choice: Choice): Promise<boolean> {
    setSending(true);
    setPressed(choice.source === 'event' ? null : personId);
    setRefused(null);
    const path = `/api/v1/persons/${personId}/presentation-text`;
    const answer = await apiRequest(apiUrl, path, { method: 'PUT', body: choice });
    setSending(false);
    if (answer.ok) {
      toast.success(t(DONE_WORD[choice.source], { name }));
      onSaved();
    } else setRefused(failureMessage(answer, t, t('admin.orgPersons.bigScreen.saveError')));
    return answer.ok;
  }
  return { sending, pressed, refused, forget: () => setRefused(null), save };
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
  const { sending, pressed, refused, forget, save } = useTextSave(apiUrl, reload);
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
        pressed={pressed}
        onChoose={(row, source) => void save(row, { source })}
      />
      {changing && (
        <PresentationTextDialog
          row={changing}
          busy={sending}
          refused={refused}
          onCancel={() => change(null)}
          onSave={(text) =>
            void save(changing, { source: 'event', text }).then(
              (saved) => saved && setChanging(null),
            )
          }
        />
      )}
    </div>
  );
}
